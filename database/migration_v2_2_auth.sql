-- Migration v2.2: Add OTP columns for Authentication
-- Run this in your Supabase SQL Editor

ALTER TABLE users 
ADD COLUMN IF NOT EXISTS otp_code TEXT;

ALTER TABLE users 
ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMP WITH TIME ZONE;
