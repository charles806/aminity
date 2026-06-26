require('dotenv').config();

import express, { json } from 'express';
import cors from 'cors';
import morgan from 'morgan';
import connectDB from './src/config/db';
import routes from './src/routes';
import errorHandler from './src/middleware/errorHandler';

const app = express();
const PORT = process.env.PORT;

app.use(cors());
app.use(morgan('dev'));
app.use(json());

app.use('/api/v1', routes);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use(errorHandler);

connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
});
