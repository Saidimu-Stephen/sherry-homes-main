/** @format */

import crypto from "crypto";
import jwt from "jsonwebtoken";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/lib/authOptions";
import connectDB from "@/app/lib/mongodb";
import { getStore } from "@/app/lib/store";
import User from "@/app/models/users";

const globalForAuth = globalThis;

export function getJwtSecret() {
  const configured =
    process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET || "";
  if (configured) return configured;

  if (!globalForAuth.__tavaniJwtFallback) {
    globalForAuth.__tavaniJwtFallback = crypto.randomBytes(32).toString("hex");
  }
  return globalForAuth.__tavaniJwtFallback;
}

export function extractBearerToken(req) {
  const authHeader = req?.headers?.get?.("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return "";
  let token = authHeader.slice(7).trim();
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'"))
  ) {
    token = token.slice(1, -1);
  }
  return token;
}

export function isHostOrAdmin(user) {
  if (!user) return false;
  return (
    ["super_admin", "manager", "host"].includes(user.role) ||
    String(user.email || "").toLowerCase() === "stevensaidimu@gmail.com"
  );
}

export function isSuperAdmin(user) {
  if (!user) return false;
  return (
    user.role === "super_admin" ||
    String(user.email || "").toLowerCase() === "stevensaidimu@gmail.com"
  );
}

export async function getRequestSessionUser(req) {
  const token = extractBearerToken(req);
  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret());
      if (decoded && (decoded.email || decoded.username || decoded.userId)) {
        return {
          id: String(decoded.userId || ""),
          email: String(decoded.email || "").toLowerCase(),
          username: String(decoded.username || ""),
          role: String(decoded.role || "guest"),
          source: "jwt",
        };
      }
    } catch {
      // Fall through to NextAuth session check
    }
  }

  try {
    const session = await getServerSession(authOptions);
    if (session?.user?.email) {
      const email = session.user.email.trim().toLowerCase();
      let role = "guest";
      let username = email.split("@")[0] || "guest";
      let id = String(session.user.id || email);

      const connected = await connectDB();
      if (!connected) {
        const found = getStore().users.find(
          (u) => (u.email || "").toLowerCase() === email
        );
        if (found) {
          role = found.role || "guest";
          username = found.username || username;
          id = String(found._id || id);
        }
      } else {
        const found = await User.findOne({ email }).select("_id role username");
        if (found) {
          role = found.role || "guest";
          username = found.username || username;
          id = String(found._id || id);
        }
      }

      return {
        id,
        email,
        username,
        role,
        name: session.user.name || "",
        source: "nextauth",
      };
    }
  } catch {
    // Ignore session lookup failures
  }

  return null;
}
