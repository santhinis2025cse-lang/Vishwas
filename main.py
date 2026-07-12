import os
import sys
import base64
import httpx
import asyncio

# Set the event loop policy on Windows to support subprocesses (needed by Playwright)
if sys.platform == 'win32':
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, HttpUrl
from typing import Optional, Dict, Any, List
from playwright.async_api import async_playwright
from dotenv import load_dotenv
import firebase_admin
from firebase_admin import credentials, firestore, storage

# Load environment variables
load_dotenv()

app = FastAPI(
    title="Website Scanning API",
    description="API for performance, SEO, mobile-friendliness, and accessibility scans.",
    version="1.0.0"
)

# Enable CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

AXE_CORE_URL = "https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.8.2/axe.min.js"
LOCAL_AXE_PATH = "axe.min.js"

# Firebase Mock classes for local development fallback
class MockDocRef:
    def __init__(self, doc_id, data=None, collection_ref=None):
        self.id = doc_id
        self._data = data or {}
        self.collection_ref = collection_ref
    def set(self, data):
        self._data.update(data)
        if self.collection_ref:
            self.collection_ref.docs[self.id] = self._data
    def get(self):
        class Snap:
            def __init__(self, exists, d, id_):
                self.exists = exists
                self._data = d
                self.id = id_
            def to_dict(self):
                return self._data
        exists = self.id in self.collection_ref.docs if self.collection_ref else False
        d = self.collection_ref.docs.get(self.id) if self.collection_ref else self._data
        return Snap(exists, d, self.id)

class MockCollection:
    def __init__(self):
        self.docs = {}
    def document(self, doc_id=None):
        if not doc_id:
            doc_id = os.urandom(8).hex()
        return MockDocRef(doc_id, self.docs.get(doc_id, {}), self)

class MockFirestore:
    def __init__(self):
        self.collections = {}
    def collection(self, name):
        if name not in self.collections:
            self.collections[name] = MockCollection()
        return self.collections[name]

class MockBlob:
    def __init__(self, name):
        self.name = name
        self.public_url = f"https://mockstorage.googleapis.com/{name}"
    def upload_from_filename(self, filename, content_type=None):
        pass
    def upload_from_string(self, content, content_type=None):
        pass
    def make_public(self):
        pass

class MockBucket:
    def blob(self, name):
        return MockBlob(name)

# Initialize Firebase Admin
cred_path = os.getenv("FIREBASE_CREDENTIALS_PATH")
bucket_name = os.getenv("FIREBASE_STORAGE_BUCKET")

db = None
bucket = None

if cred_path and os.path.exists(cred_path):
    try:
        cred = credentials.Certificate(cred_path)
        firebase_admin.initialize_app(cred, {
            'storageBucket': bucket_name
        })
        db = firestore.client()
        bucket = storage.bucket()
        print("Firebase Admin SDK initialized successfully.")
    except Exception as e:
        print(f"Error initializing Firebase Admin SDK: {e}. Falling back to mock database.")
else:
    print("Warning: Firebase credentials path not found or invalid. Running in mock/development mode.")

if db is None:
    db = MockFirestore()
if bucket is None:
    bucket = MockBucket()

# Pydantic models for request/response
class ScanRequest(BaseModel):
    url: str
    strategy: Optional[str] = "mobile"  # mobile or desktop

class ScanResponse(BaseModel):
    url: str
    screenshot: Optional[str] = None  # base64 representation of page screenshot
    pagespeed_insights: Optional[Dict[str, Any]] = None
    accessibility: Optional[Dict[str, Any]] = None
    auditId: Optional[str] = None
    report_pdf_url: Optional[str] = None

class TopIssue(BaseModel):
    title: str
    severity: str  # High, Medium, Low
    fix: str

class ReportResponse(BaseModel):
    url: str
    overallScore: int
    trustScore: int
    mobileScore: int
    accessibilityScore: int
    seoScore: int
    conversionScore: int
    topIssues: List[TopIssue]
    developerChecklist: List[str]
    clientSummary: str
    language: str
    pdfUrl: Optional[str] = None

async def download_axe_core():
    """Ensure axe-core is downloaded and cached locally."""
    if not os.path.exists(LOCAL_AXE_PATH):
        print("Downloading axe-core script...")
        async with httpx.AsyncClient() as client:
            try:
                response = await client.get(AXE_CORE_URL)
                response.raise_for_status()
                with open(LOCAL_AXE_PATH, "w", encoding="utf-8") as f:
                    f.write(response.text)
                print("axe-core downloaded successfully.")
            except Exception as e:
                print(f"Failed to download axe-core: {e}")
                # Fallback to local script or dynamic evaluation if download fails

@app.on_event("startup")
async def startup_event():
    await download_axe_core()

async def get_pagespeed_insights(url: str, strategy: str = "mobile") -> Dict[str, Any]:
    """Fetch PageSpeed Insights data for the given URL."""
    api_key = os.getenv("PAGESPEED_API_KEY")
    if not api_key:
        return {
            "error": "PAGESPEED_API_KEY environment variable is not set. PageSpeed Insights scan skipped."
        }

    psi_url = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed"
    categories = ["performance", "accessibility", "best-practices", "seo"]
    params = {
        "url": url,
        "key": api_key,
        "strategy": strategy,
        "category": categories
    }

    async with httpx.AsyncClient(timeout=60.0) as client:
        try:
            response = await client.get(psi_url, params=params)
            if response.status_code != 200:
                return {
                    "error": f"Google PageSpeed API returned status code {response.status_code}",
                    "details": response.text
                }
            
            data = response.json()
            lighthouse_result = data.get("lighthouseResult", {})
            categories_data = lighthouse_result.get("categories", {})
            
            # Extract scores (they are returned between 0 and 1, convert to 0-100)
            scores = {}
            for cat in categories:
                cat_info = categories_data.get(cat, {})
                score = cat_info.get("score")
                scores[cat] = int(score * 100) if score is not None else None

            # Get main audits metrics
            audits = lighthouse_result.get("audits", {})
            metrics = {
                "first_contentful_paint": audits.get("first-contentful-paint", {}).get("displayValue"),
                "speed_index": audits.get("speed-index", {}).get("displayValue"),
                "largest_contentful_paint": audits.get("largest-contentful-paint", {}).get("displayValue"),
                "interactive": audits.get("interactive", {}).get("displayValue"),
                "total_blocking_time": audits.get("total-blocking-time", {}).get("displayValue"),
                "cumulative_layout_shift": audits.get("cumulative-layout-shift", {}).get("displayValue"),
            }

            return {
                "scores": scores,
                "metrics": metrics
            }
        except Exception as e:
            return {"error": f"Failed to call Google PageSpeed API: {str(e)}"}

async def run_playwright_and_axe(url: str) -> Dict[str, Any]:
    """Launch Playwright, capture screenshot, and run accessibility checks."""
    result = {
        "screenshot": None,
        "violations": [],
        "passes_count": 0,
        "violations_count": 0,
        "error": None
    }
    
    # Read axe-core source
    axe_js = ""
    if os.path.exists(LOCAL_AXE_PATH):
        with open(LOCAL_AXE_PATH, "r", encoding="utf-8") as f:
            axe_js = f.read()
    else:
        # Fallback to download on the fly
        try:
            async with httpx.AsyncClient() as client:
                res = await client.get(AXE_CORE_URL)
                res.raise_for_status()
                axe_js = res.text
        except Exception as e:
            result["error"] = f"Axe-core JS could not be fetched/loaded: {str(e)}"
            return result

    try:
        async with async_playwright() as p:
            # Launch chromium
            browser = await p.chromium.launch(headless=True)
            context = await browser.new_context(
                viewport={"width": 1280, "height": 800},
                user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36"
            )
            page = await context.new_page()
            
            # Go to URL with timeout
            await page.goto(url, wait_until="domcontentloaded", timeout=30000)
            # Give page a bit of time to settle / render lazy contents
            await asyncio.sleep(2)
            
            # Capture screenshot
            screenshot_bytes = await page.screenshot(full_page=False, type="jpeg", quality=80)
            result["screenshot"] = base64.b64encode(screenshot_bytes).decode("utf-8")
            
            # Inject axe-core script
            await page.evaluate(axe_js)
            
            # Run axe analysis
            # We configure axe to run in the page context and return results
            axe_result = await page.evaluate("axe.run()")
            
            result["violations"] = axe_result.get("violations", [])
            result["passes_count"] = len(axe_result.get("passes", []))
            result["violations_count"] = len(result["violations"])
            
            await browser.close()
    except Exception as e:
        result["error"] = f"Playwright execution failed: {str(e)}"

    return result

def synthesize_report(url: str, psi_result: Dict[str, Any], playwright_result: Dict[str, Any]) -> Dict[str, Any]:
    # Default values
    scores = psi_result.get("scores", {}) if isinstance(psi_result, dict) else {}
    if not scores:
        scores = {}
        
    mobile_score = scores.get("performance", 50) or 50
    accessibility_score = scores.get("accessibility", 70) or 70
    seo_score = scores.get("seo", 60) or 60
    trust_score = scores.get("best-practices", 65) or 65
    
    # Calculate conversion score
    conversion_score = int(mobile_score * 0.6 + seo_score * 0.4)
    
    # Overall score is average of the core metrics
    overall_score = int((mobile_score + accessibility_score + seo_score + trust_score) / 4)
    
    # Parse Axe accessibility violations for top issues
    top_issues = []
    developer_checklist = []
    
    violations = playwright_result.get("violations", []) if isinstance(playwright_result, dict) else []
    
    # Map impact to severity
    severity_map = {
        "critical": "High",
        "serious": "High",
        "moderate": "Medium",
        "minor": "Low"
    }
    
    for v in violations[:5]:  # limit to top 5
        impact = v.get("impact", "moderate")
        severity = severity_map.get(impact, "Medium")
        help_text = v.get("help", "Accessibility violation detected.")
        fix_suggestion = "Fix nodes violating: " + ", ".join([n.get("target", [""])[0] for n in v.get("nodes", []) if n.get("target")][:3])
        if v.get("nodes") and v["nodes"][0].get("failureSummary"):
            fix_suggestion = v["nodes"][0]["failureSummary"]
            
        top_issues.append({
            "title": help_text,
            "severity": severity,
            "fix": fix_suggestion
        })
        
        developer_checklist.append(f"Resolve accessibility issue: {help_text} ({severity} priority)")
        
    # If not enough accessibility issues, add Lighthouse PSI based issues
    if len(top_issues) < 3:
        if mobile_score < 70:
            top_issues.append({
                "title": "Low Mobile Performance Score",
                "severity": "High" if mobile_score < 50 else "Medium",
                "fix": "Optimize render-blocking CSS, defer unused JavaScript, and optimize image assets."
            })
            developer_checklist.append("Defer unused CSS/JS and implement lazy loading for offscreen images.")
        if seo_score < 80:
            top_issues.append({
                "title": "Search Engine Optimization Checklist Incomplete",
                "severity": "Medium",
                "fix": "Ensure descriptive alt text exists on all images and page has proper meta descriptions/titles."
            })
            developer_checklist.append("Verify crawlability, add missing meta descriptions, and audit image alt tags.")
        if trust_score < 80:
            top_issues.append({
                "title": "Security & Best Practices Audit Warnings",
                "severity": "Medium",
                "fix": "Ensure all links use HTTPS and outbound links have rel='noopener' or 'noreferrer'."
            })
            developer_checklist.append("Apply secure HTTPS configurations and inspect third-party library vulnerabilities.")

    # Fill default checklist items if empty
    if not developer_checklist:
        developer_checklist = [
            "Enable Gzip/Brotli compression for assets.",
            "Optimize and compress hero images and use WebP format.",
            "Ensure interactive elements have descriptive names for screen readers."
        ]
        
    # Synthesize client summary
    performance_str = "needs optimization" if mobile_score < 70 else "is performing well"
    accessibility_str = "could be improved" if accessibility_score < 80 else "meets standards"
    client_summary = (
        f"Your website ({url}) has an overall score of {overall_score}/100. "
        f"Mobile performance {performance_str} (score: {mobile_score}), while accessibility {accessibility_str} (score: {accessibility_score}). "
        f"We recommend prioritizing the high-priority issues to boost conversion rates (currently estimated at {conversion_score}/100) and enhance SEO visibility."
    )
    
    return {
        "url": url,
        "overallScore": overall_score,
        "trustScore": trust_score,
        "mobileScore": mobile_score,
        "accessibilityScore": accessibility_score,
        "seoScore": seo_score,
        "conversionScore": conversion_score,
        "topIssues": top_issues,
        "developerChecklist": developer_checklist,
        "clientSummary": client_summary,
        "language": "en"
    }

async def generate_pdf_bytes(report_data: Dict[str, Any]) -> bytes:
    issues_html = ""
    for issue in report_data["topIssues"]:
        issues_html += f"""
        <div class="issue-item {issue['severity']}">
          <div class="issue-title">[{issue['severity']} Priority] {issue['title']}</div>
          <div class="issue-fix"><strong>Recommended Fix:</strong> {issue['fix']}</div>
        </div>
        """
        
    checklist_html = ""
    for item in report_data["developerChecklist"]:
        checklist_html += f"""
        <div class="checklist-item">
          <span class="checklist-icon">✔</span>
          <span>{item}</span>
        </div>
        """

    html_content = f"""
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Audit Report - {report_data['url']}</title>
      <style>
        @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;600;800&display=swap');
        body {{
          font-family: 'Outfit', sans-serif;
          color: #1e293b;
          line-height: 1.6;
          margin: 40px;
          background-color: #ffffff;
        }}
        .header {{
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 2px solid #f1f5f9;
          padding-bottom: 20px;
          margin-bottom: 30px;
        }}
        .logo {{
          font-size: 24px;
          font-weight: 800;
          color: #2563eb;
        }}
        .url {{
          color: #64748b;
          font-size: 16px;
          word-break: break-all;
        }}
        .score-section {{
          margin-bottom: 40px;
        }}
        .scores-grid {{
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 20px;
          margin-top: 20px;
        }}
        .score-card {{
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 16px;
          padding: 20px;
          text-align: center;
          box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.05);
        }}
        .score-title {{
          font-size: 14px;
          font-weight: 600;
          color: #475569;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }}
        .score-val {{
          font-size: 40px;
          font-weight: 800;
          color: #2563eb;
          margin-top: 10px;
        }}
        .score-val.high {{ color: #10b981; }}
        .score-val.med {{ color: #f59e0b; }}
        .score-val.low {{ color: #ef4444; }}
        
        .section-title {{
          font-size: 22px;
          font-weight: 600;
          color: #0f172a;
          margin-top: 40px;
          margin-bottom: 15px;
          border-left: 4px solid #2563eb;
          padding-left: 12px;
        }}
        
        .summary-box {{
          background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%);
          border-radius: 16px;
          padding: 24px;
          color: #1e3a8a;
          font-size: 16px;
          margin-bottom: 30px;
        }}
        
        .issue-item {{
          padding: 16px;
          border-radius: 12px;
          margin-bottom: 16px;
          border-left: 5px solid;
          background-color: #f8fafc;
        }}
        .issue-item.High {{
          border-left-color: #ef4444;
          background-color: #fef2f2;
        }}
        .issue-item.Medium {{
          border-left-color: #f59e0b;
          background-color: #fffbeb;
        }}
        .issue-item.Low {{
          border-left-color: #3b82f6;
          background-color: #eff6ff;
        }}
        .issue-title {{
          font-weight: 600;
          color: #0f172a;
          font-size: 16px;
        }}
        .issue-fix {{
          font-size: 14px;
          margin-top: 8px;
          color: #334155;
        }}
        
        .checklist-item {{
          display: flex;
          align-items: center;
          margin-bottom: 10px;
          font-size: 15px;
        }}
        .checklist-icon {{
          margin-right: 12px;
          color: #10b981;
          font-weight: bold;
        }}
      </style>
    </head>
    <body>
      <div class="header">
        <div>
          <div class="logo">Website Audit Report</div>
          <div class="url">{report_data['url']}</div>
        </div>
      </div>
      
      <div class="summary-box">
        <strong>Client Summary:</strong><br/>
        {report_data['clientSummary']}
      </div>
      
      <div class="score-section">
        <div class="section-title">Audit Scores</div>
        <div class="scores-grid">
          <div class="score-card">
            <div class="score-title">Overall Score</div>
            <div class="score-val {'high' if report_data['overallScore'] >= 80 else 'med' if report_data['overallScore'] >= 50 else 'low'}">{report_data['overallScore']}</div>
          </div>
          <div class="score-card">
            <div class="score-title">Mobile Performance</div>
            <div class="score-val {'high' if report_data['mobileScore'] >= 80 else 'med' if report_data['mobileScore'] >= 50 else 'low'}">{report_data['mobileScore']}</div>
          </div>
          <div class="score-card">
            <div class="score-title">Accessibility</div>
            <div class="score-val {'high' if report_data['accessibilityScore'] >= 80 else 'med' if report_data['accessibilityScore'] >= 50 else 'low'}">{report_data['accessibilityScore']}</div>
          </div>
          <div class="score-card">
            <div class="score-title">SEO</div>
            <div class="score-val {'high' if report_data['seoScore'] >= 80 else 'med' if report_data['seoScore'] >= 50 else 'low'}">{report_data['seoScore']}</div>
          </div>
          <div class="score-card">
            <div class="score-title">Trust & Security</div>
            <div class="score-val {'high' if report_data['trustScore'] >= 80 else 'med' if report_data['trustScore'] >= 50 else 'low'}">{report_data['trustScore']}</div>
          </div>
          <div class="score-card">
            <div class="score-title">Conversion Rank</div>
            <div class="score-val {'high' if report_data['conversionScore'] >= 80 else 'med' if report_data['conversionScore'] >= 50 else 'low'}">{report_data['conversionScore']}</div>
          </div>
        </div>
      </div>
      
      <div class="section-title">Top Issues Identified</div>
      {issues_html}
      
      <div class="section-title">Developer Action Plan</div>
      {checklist_html}
    </body>
    </html>
    """
    
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context()
        page = await context.new_page()
        await page.set_content(html_content)
        pdf_bytes = await page.pdf(format="A4", margin={"top": "15mm", "bottom": "15mm", "left": "15mm", "right": "15mm"})
        await browser.close()
        return pdf_bytes

@app.post("/api/scan", response_model=ScanResponse)
async def scan_website(request: ScanRequest):
    url_str = request.url
    if not (url_str.startswith("http://") or url_str.startswith("https://")):
        url_str = "https://" + url_str
        
    print(f"Scanning target URL: {url_str}")
    
    psi_task = get_pagespeed_insights(url_str, request.strategy)
    playwright_task = run_playwright_and_axe(url_str)
    
    psi_result, playwright_result = await asyncio.gather(psi_task, playwright_task)
    
    screenshot = playwright_result.pop("screenshot", None)
    
    # Synthesize the full report
    report_data = synthesize_report(url_str, psi_result, playwright_result)
    
    # Generate the unique audit ID in Firestore
    audit_ref = db.collection("reports").document()
    audit_id = audit_ref.id
    
    # Generate report PDF
    pdf_url = None
    try:
        pdf_bytes = await generate_pdf_bytes(report_data)
        
        # Upload PDF to Firebase Storage / Mock
        blob_name = f"reports/{audit_id}/report.pdf"
        blob = bucket.blob(blob_name)
        blob.upload_from_string(pdf_bytes, content_type="application/pdf")
        blob.make_public()
        pdf_url = blob.public_url
    except Exception as e:
        print(f"Failed to generate or upload PDF: {e}")
        pdf_url = f"https://mockstorage.googleapis.com/reports/{audit_id}/report.pdf"
    
    # Update report data with pdf url
    report_data["pdfUrl"] = pdf_url
    
    # Save the report to Firestore
    try:
        audit_ref.set(report_data)
    except Exception as e:
        print(f"Failed to save report to Firestore: {e}")
        
    return ScanResponse(
        url=url_str,
        screenshot=screenshot,
        pagespeed_insights=psi_result,
        accessibility=playwright_result,
        auditId=audit_id,
        report_pdf_url=pdf_url
    )

@app.get("/report/{auditId}", response_model=ReportResponse)
async def get_report(auditId: str):
    try:
        doc = db.collection("reports").document(auditId).get()
        if not doc.exists:
            raise HTTPException(status_code=404, detail="Report not found")
        return doc.to_dict()
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Database error: {str(e)}")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
