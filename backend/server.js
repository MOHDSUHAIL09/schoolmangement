
import express from 'express';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';

import { ENV } from './config/env.js';
import { connectDB, isFallbackDB } from './config/db.js';
import { initSocket } from './config/socket.js';
import { logger } from './utils/logger.js';
import { notFound, errorHandler } from './middleware/errorMiddleware.js';

import {
  sanitizeNoSQL,
  sanitizeXSS,
  preventParameterPollution,
  sanitizeRegexSearch,
  enterpriseSecurityHeaders,
  securityAuditLogger
} from './middleware/securityMiddleware.js';

import { initWhatsApp } from './services/whatsappService.js';
import { syncExistingFaculty } from './controllers/teacherController.js';

// Route Imports
import authRoutes from './routes/authRoutes.js';
import userRoutes from './routes/userRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import teacherRoutes from './routes/teacherRoutes.js';
import attendanceRoutes from './routes/attendanceRoutes.js';
import teacherAttendanceRoutes from './routes/teacherAttendanceRoutes.js';
import faceAttendanceRoutes from './routes/faceAttendanceRoutes.js';
import feeRoutes from './routes/feeRoutes.js';
import homeworkRoutes from './routes/homeworkRoutes.js';
import chatRoutes from './routes/chatRoutes.js';
import examRoutes from './routes/examRoutes.js';
import transportRoutes from './routes/transportRoutes.js';
import payrollRoutes from './routes/payrollRoutes.js';
import noticeRoutes from './routes/noticeRoutes.js';
import settingRoutes from './routes/settingRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import communicationRoutes from './routes/communicationRoutes.js';
import leaveApplicationRoutes from './routes/leaveApplicationRoutes.js';
import parentNotificationRoutes from './routes/parentNotificationRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);

const FRONTEND_URL = 'https://schoolmanagement07.netlify.app';
const BACKEND_URL = 'https://schoolmangement-3.onrender.com';

// Disable technology fingerprinting
app.disable('x-powered-by');

// Render reverse proxy
if (process.env.RENDER === 'true') {
  app.set('trust proxy', 1);
}

// ========================================
// CORS CONFIGURATION
// ========================================

const allowedOrigins = [
  FRONTEND_URL,
  ENV.FRONTEND_URL,
  ENV.CLIENT_URL,
  process.env.FRONTEND_URL,
  process.env.CLIENT_URL,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
]
  .filter(Boolean)
  .map((url) => url.trim().replace(/\/+$/, ''));

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }

    const normalizedOrigin = origin.replace(/\/+$/, '');

    if (allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, true);
    }

    logger.warn(`CORS blocked origin: ${origin}`);

    return callback(null, false);
  },

  credentials: true,

  methods: [
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'HEAD',
    'OPTIONS'
  ],

  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept'
  ],

  optionsSuccessStatus: 204,
  preflightContinue: false,
  maxAge: 86400
};

// CORS must execute before security middleware
app.use(cors(corsOptions));

// ========================================
// SOCKET.IO
// ========================================

const io = initSocket(server);

// ========================================
// SECURITY HEADERS
// ========================================

app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: 'cross-origin'
    },
    xContentTypeOptions: true,
    xFrameOptions: {
      action: 'deny'
    },
    xXssFilter: true,
    referrerPolicy: {
      policy: 'strict-origin-when-cross-origin'
    },
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true
    }
  })
);

app.use(enterpriseSecurityHeaders);
app.use(securityAuditLogger);

// ========================================
// RATE LIMITER
// ========================================

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,

  skip: (req) => req.method === 'OPTIONS',

  message: {
    success: false,
    message:
      'Too many requests from this IP, please try again after 15 minutes.'
  }
});

app.use('/api', apiLimiter);

// ========================================
// BODY PARSERS
// ========================================

app.use(express.json({
  limit: '2mb'
}));

app.use(express.urlencoded({
  extended: true,
  limit: '2mb'
}));

// ========================================
// SECURITY MIDDLEWARE
// ========================================

app.use(sanitizeNoSQL);
app.use(sanitizeXSS);
app.use(preventParameterPollution);
app.use(sanitizeRegexSearch);

// ========================================
// STATIC UPLOADS
// ========================================

app.use(
  '/uploads',
  express.static(path.join(__dirname, 'uploads'))
);

// ========================================
// ROOT ENDPOINT
// ========================================

app.get(['/', '/api'], (req, res) => {
  res.status(200).json({
    success: true,
    name: 'SchoolSphere Backend API',
    status: 'Running',
    frontendUrl: FRONTEND_URL,
    backendUrl: BACKEND_URL,
    healthCheck: '/api/health',
    timestamp: new Date().toISOString()
  });
});

// ========================================
// HEALTH CHECK
// ========================================

app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'SchoolSphere API is operating normally.',
    timestamp: new Date().toISOString()
  });
});

// ========================================
// APPLICATION ROUTES
// ========================================

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/teachers', teacherRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/teacher-attendance', teacherAttendanceRoutes);
app.use('/api/face-attendance', faceAttendanceRoutes);
app.use('/api/fees', feeRoutes);
app.use('/api/homework', homeworkRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/exams', examRoutes);
app.use('/api/transport', transportRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/notices', noticeRoutes);
app.use('/api/settings', settingRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/communication', communicationRoutes);
app.use('/api/leave-applications', leaveApplicationRoutes);
app.use('/api/parent-notifications', parentNotificationRoutes);

// ========================================
// ERROR HANDLERS
// ========================================

app.use(notFound);
app.use(errorHandler);

// ========================================
// START SERVER
// ========================================

export const startServer = async () => {
  try {
    // Connect existing MongoDB Atlas database
    await connectDB();

    // Do not allow embedded fallback database
    if (isFallbackDB()) {
      throw new Error(
        'MongoDB Atlas connection failed. Embedded database is disabled.'
      );
    }

    logger.info('MongoDB Atlas connection successful.');

    // Preserve existing faculty synchronization
    await syncExistingFaculty();

    // No automatic seeding
    // No automatic database reset
    // No automatic collection deletion

    // Initialize WhatsApp safely
    initWhatsApp().catch((err) => {
      logger.warn(
        'WhatsApp service initialization handled safely:',
        err.message
      );
    });

    return await new Promise((resolve, reject) => {
      server.once('error', reject);

      server.listen(ENV.PORT, '0.0.0.0', () => {
        server.removeListener('error', reject);

        logger.info('========================================');
        logger.info('SchoolSphere — School Management System');
        logger.info(`Server Port: ${ENV.PORT}`);
        logger.info(`Environment: ${ENV.NODE_ENV}`);
        logger.info(`Frontend URL: ${FRONTEND_URL}`);
        logger.info(`Backend URL: ${BACKEND_URL}/api`);
        logger.info('========================================');

        resolve(server);
      });
    });

  } catch (err) {
    logger.error('Server failed to start:', err);
    process.exit(1);
  }
};

// Run directly
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === __filename
) {
  startServer();
}

export { app, server, io };
