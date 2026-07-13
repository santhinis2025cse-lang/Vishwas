const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const authRoutes = require('./routes/auth');
const scanRoutes = require('./routes/scan');
const paymentRoutes = require('./routes/payment');
const reportRoutes = require('./routes/report');
const auditsRoutes = require('./routes/audits');
const supportRoutes = require('./routes/support');
const agentRoutes = require('./routes/agents');

const app = express();

// Middlewares
app.use(helmet());
app.use(cors({ origin: '*' }));
app.use(express.json());

// Routes
app.use('/api/auth', authRoutes);
app.use('/api', scanRoutes);
app.use('/api', paymentRoutes);
app.use('/api', reportRoutes);
app.use('/api', auditsRoutes);
app.use('/api', supportRoutes);
app.use('/api', agentRoutes);

// Health Check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('[Express Error]', err.stack);
  res.status(500).json({ error: 'Internal Server Error', message: err.message });
});

module.exports = app;
