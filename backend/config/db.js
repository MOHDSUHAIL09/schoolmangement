
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { ENV } from './env.js';
import { logger } from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mongoServer = null;
let usingFallbackDB = false;

export const isFallbackDB = () => usingFallbackDB;

const startEmbeddedMongo = async () => {
  const dbPath = path.resolve(__dirname, '..', '.mongodb-data');
  fs.mkdirSync(dbPath, { recursive: true });

  try {
    mongoServer = await MongoMemoryServer.create({
      instance: {
        dbPath,
        storageEngine: 'wiredTiger'
      }
    });
  } catch (err) {
    logger.warn(`Persistent embedded DB fallback triggered ephemeral mode: ${err.message}`);
    mongoServer = await MongoMemoryServer.create();
  }

  usingFallbackDB = true;
  const localUri = mongoServer.getUri();
  await mongoose.connect(localUri);
  logger.info(`Embedded MongoDB Connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
};

export const connectDB = async () => {
  mongoose.set('strictQuery', false);

  if (ENV.MONGO_URI) {
    try {
      logger.info('Connecting to MongoDB Atlas...');
      await mongoose.connect(ENV.MONGO_URI, {
        serverSelectionTimeoutMS: 8000
      });
      usingFallbackDB = false;
      logger.info(
        `MongoDB Atlas Connected: ${mongoose.connection.host}/${mongoose.connection.name}`
      );
      return;
    } catch (error) {
      logger.warn(`MongoDB Atlas unavailable (${error.message}). Switching to local embedded MongoDB...`);
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => {});
      }
    }
  } else {
    logger.warn('MONGO_URI is missing. Starting local embedded MongoDB...');
  }

  await startEmbeddedMongo();
};

export const closeDB = async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
    mongoServer = null;
  }
};
