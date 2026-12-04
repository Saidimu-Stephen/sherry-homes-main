/** @format */

import crypto from "crypto";
import { NextResponse } from "next/server";
import connectDB from "@/app/lib/mongodb";
import { getStore } from "@/app/lib/store";
import User from "@/app/models/users";
import { resetTokens } from "@/app/lib/resetTokens";

async function sendResetEmail({ to, code }) {
  const apiKey = process.env.RESEND_API_KEY || "";
  if (!apiKey) return { sent: false, reason: "not_configured" };

  const from =
    process.env.EMAIL_FROM || "TavaniHomes <onboarding@resend.dev>";

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: "Your TavaniHomes password reset code",
      text: `Use verification code ${code} to reset your TavaniHomes password. This code expires in 15 minutes.`,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(errText || "Email delivery failed.");
  }

  return { sent: true };
}

export async function POST(req) {
  try {
    const { email } = await req.json();
    const normalizedEmail = (email || "").trim().toLowerCase();

    if (
      !normalizedEmail ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
    ) {
      return NextResponse.json(
        { success: false, msg: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    const connected = await connectDB();
    let userExists = false;

    if (connected) {
      const user = await User.findOne({ email: normalizedEmail }).select("_id");
      userExists = Boolean(user);
    } else {
      const user = getStore().users.find(
        (u) => u.email.toLowerCase() === normalizedEmail
      );
      userExists = Boolean(user);
    }

    const isDev = process.env.NODE_ENV !== "production";
    const hasEmailProvider = Boolean(process.env.RESEND_API_KEY);

    if (!hasEmailProvider && !isDev) {
      return NextResponse.json(
        {
          success: false,
          msg: "Password reset email service is not configured yet. Ask an administrator to set RESEND_API_KEY.",
        },
        { status: 503 }
      );
    }

    if (!userExists) {
      // Return generic success when email delivery is configured to prevent account enumeration
      if (hasEmailProvider) {
        return NextResponse.json({
          success: true,
          emailSent: true,
          msg: "If an account exists for that email, a 6-digit reset code has been sent.",
        });
      }
      return NextResponse.json(
        {
          success: false,
          msg: "No account was found with that email address.",
        },
        { status: 404 }
      );
    }

    const code = String(crypto.randomInt(100000, 999999));
    resetTokens.set(normalizedEmail, {
      code,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });

    if (hasEmailProvider) {
      await sendResetEmail({ to: normalizedEmail, code });
      return NextResponse.json({
        success: true,
        emailSent: true,
        msg: "A 6-digit verification code has been emailed to your address.",
      });
    }

    // Development-only preview when no email provider is configured
    return NextResponse.json({
      success: true,
      emailSent: false,
      msg: "Development mode (RESEND_API_KEY not set): use the local verification code below.",
      previewCode: code,
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    return NextResponse.json(
      { success: false, msg: "Unable to process password reset request." },
      { status: 500 }
    );
  }
}
