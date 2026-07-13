require('dotenv').config();
const app = require('./src/app');

const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(`[Vishwas Server] Running on port ${PORT}`);
  console.log(`[Vishwas Server] Environment: ${process.env.NODE_ENV || 'development'}`);
});
