/** @format */

import jwt from "jsonwebtoken";
import { getJwtSecret } from "@/app/lib/serverAuth";

const verifyToken = (req, res, next) => {
  const token = req.headers.authorization;

  if (!token) {
    return res.status(401).json({ msg: "No token, authorization denied" });
  }

  try {
    const decoded = jwt.verify(token.split(" ")[1], getJwtSecret());
    req.user = decoded.user || decoded;
    next();
  } catch {
    return res.status(401).json({ msg: "Token is not valid" });
  }
};

export default verifyToken;
