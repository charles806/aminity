# Amity API — Authentication Service

Express.js authentication API with MongoDB + Redis.

## Stack

- **Runtime:** Node.js (ESM)
- **Framework:** Express.js
- **Database:** MongoDB (Mongoose ODM)
- **Cache:** Redis (ioredis) — OTPs, rate limiting, token blacklist
- **Validation:** Zod
- **Auth:** JWT (access + refresh tokens), bcrypt password hashing

## Prerequisites

- Node.js >= 20
- MongoDB (running on `localhost:27017` or via `MONGODB_URI`)
- Redis (running on `localhost:6379` or via `REDIS_URI`)

### Quick Start with Docker

```bash
# Start MongoDB and Redis
docker run -d --name mongodb -p 27017:27017 mongo:7
docker run -d --name redis -p 6379:6379 redis:7-alpine

# Or use docker-compose
docker compose up -d
```

## Setup

```bash
git clone <repo>
cd api

cp .env.example .env
# Edit .env with your secrets

npm install
npm run dev
```

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `5000` | Server port |
| `NODE_ENV` | `development` | Environment |
| `MONGODB_URI` | `mongodb://localhost:27017/amity` | MongoDB connection string |
| `REDIS_URI` | `redis://localhost:6379` | Redis connection string |
| `JWT_SECRET` | — | JWT signing secret (min 32 chars) |
| `JWT_REFRESH_SECRET` | — | Refresh token secret (min 32 chars) |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access token lifetime |
| `JWT_REFRESH_EXPIRES_IN` | `7d` | Refresh token lifetime |
| `OTP_EXPIRY_SECONDS` | `300` | OTP code TTL (seconds) |

## API Endpoints

All endpoints are prefixed with `/api/v1/auth`.

### Register

```
POST /api/v1/auth/register
Body: { firstName, lastName, username, email, phoneNumber?, password }
```

Creates user (pending verification), sends OTP to email (logged to console).

### Verify OTP

```
POST /api/v1/auth/verify-otp
Body: { email, otp }
```

Marks email as verified, sets status to active.

### Login

```
POST /api/v1/auth/login
Body: { email, password }
```

Returns `{ user, accessToken, refreshToken }`. Rate limited: 5 attempts / 15 min.

### Refresh Token

```
POST /api/v1/auth/refresh
Body: { refreshToken }
```

Returns `{ accessToken }`.

### Logout

```
POST /api/v1/auth/logout
Body: { accessToken, refreshToken }
```

Blacklists access token in Redis, revokes session in MongoDB.

### Forgot Password

```
POST /api/v1/auth/forgot-password
Body: { email }
```

Generates OTP and stores in Redis (logged to console).

### Reset Password

```
POST /api/v1/auth/reset-password
Body: { email, otp, password }
```

Verifies OTP, updates password, revokes all sessions.

## Error Response Format

```json
{
  "success": false,
  "statusCode": 400,
  "message": "Validation error description"
}
```

## Running Tests

```bash
npm test
```

Requires MongoDB and Redis running locally. Uses `amity_test` database and Redis DB index 2.

## Project Structure

```
api/
├── server.js                 # Entry point
├── src/
│   ├── config/
│   │   ├── db.js             # MongoDB connection
│   │   ├── redis.js          # Redis connection
│   │   └── env.js            # Env validation (zod)
│   ├── models/
│   │   ├── user.js           # User schema
│   │   └── session.js        # UserSession schema (refresh tokens)
│   ├── services/
│   │   ├── auth.js           # Auth business logic
│   │   ├── user.js           # User read operations
│   │   └── redisClient.js    # Redis helpers (OTP, blacklist, rate limit)
│   ├── controllers/
│   │   ├── auth.js           # Auth request handlers
│   │   └── user.js           # User request handlers
│   ├── routes/
│   │   ├── index.js          # Route aggregator
│   │   ├── auth.js           # Auth routes
│   │   └── user.js           # User routes (protected)
│   ├── middleware/
│   │   ├── auth.js           # JWT verification + blacklist check
│   │   ├── rateLimiter.js    # Redis-based rate limiting
│   │   ├── validate.js       # Zod validation middleware
│   │   └── errorHandler.js   # Centralized error handling
│   └── utils/
│       ├── ApiError.js       # Custom error class
│       ├── jwt.js            # JWT sign/verify helpers
│       └── otp.js            # OTP generator
├── tests/
│   └── auth.test.js          # Integration tests
├── .env.example
├── vitest.config.js
└── package.json
```
