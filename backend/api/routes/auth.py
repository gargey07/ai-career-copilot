from __future__ import annotations
import logging
import random
import string
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, HTTPException, Response, Request
from pydantic import BaseModel
from core.access_token import generate_dashboard_token
from core.email_sender import _send_email
from database.supabase_client import get_supabase
from core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()
router = APIRouter()

class SendOtpRequest(BaseModel):
    email: str

class VerifyOtpRequest(BaseModel):
    email: str
    code: str

@router.post("/send-otp")
async def send_otp(payload: SendOtpRequest):
    email = payload.email.strip().lower()
    if not email:
        raise HTTPException(400, "Email is required")
        
    supabase = get_supabase()
    user_resp = supabase.table("users").select("id").eq("email", email).execute()
    users = user_resp.data or []
    
    if not users:
        # Don't leak whether user exists or not, but we can't send OTP to non-existent users
        return {"ok": True, "message": "If the email is registered, an OTP has been sent."}
    
    user_id = users[0]["id"]
    code = "".join(random.choices(string.digits, k=6))
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat()
    
    # Save to database
    supabase.table("users").update({
        "otp_code": code,
        "otp_expires_at": expires_at
    }).eq("id", user_id).execute()
    
    # Send email
    subject = "Your Login Code"
    html = f"""
    <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; color: #1f2937;">
        <h2>Login to AI Career Copilot</h2>
        <p>Your one-time passcode is:</p>
        <h1 style="background: #f3f4f6; padding: 12px; letter-spacing: 4px; text-align: center; border-radius: 8px;">{code}</h1>
        <p style="color: #6b7280; font-size: 14px;">This code expires in 15 minutes.</p>
    </div>
    """
    
    try:
        await _send_email(email, subject, html, "")
    except Exception as e:
        logger.error(f"Failed to send OTP to {email}: {e}")
        raise HTTPException(500, "Failed to send email")
        
    return {"ok": True, "message": "If the email is registered, an OTP has been sent."}

@router.post("/verify-otp")
async def verify_otp(payload: VerifyOtpRequest, response: Response):
    email = payload.email.strip().lower()
    code = payload.code.strip()
    
    if not email or not code:
        raise HTTPException(400, "Email and code are required")
        
    supabase = get_supabase()
    user_resp = supabase.table("users").select("id, name, otp_code, otp_expires_at").eq("email", email).execute()
    users = user_resp.data or []
    
    if not users:
        raise HTTPException(401, "Invalid code or email")
        
    user = users[0]
    
    if user.get("otp_code") != code:
        raise HTTPException(401, "Invalid code")
        
    expires_at_str = user.get("otp_expires_at")
    if not expires_at_str:
        raise HTTPException(401, "Code expired")
        
    try:
        expires_at = datetime.fromisoformat(expires_at_str)
        if datetime.now(timezone.utc) > expires_at:
            raise HTTPException(401, "Code expired")
    except ValueError:
        raise HTTPException(401, "Invalid expiration")
        
    # Clear the OTP
    supabase.table("users").update({
        "otp_code": None,
        "otp_expires_at": None
    }).eq("id", user["id"]).execute()
    
    # Generate token
    token = generate_dashboard_token(user["id"])
    
    # Set HttpOnly cookie
    response.set_cookie(
        key="auth_token",
        value=token,
        httponly=True,
        secure=True,
        samesite="lax",
        max_age=30 * 24 * 60 * 60  # 30 days
    )
    
    name = user.get("name") or "User"
    return {"ok": True, "token": token, "name": name, "id": user["id"]}

@router.post("/logout")
async def logout(response: Response):
    response.delete_cookie("auth_token", httponly=True, secure=True, samesite="lax")
    return {"ok": True}
