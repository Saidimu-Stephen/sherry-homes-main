/** @format */

import connectDB from "@/app/lib/mongodb";
import { getStore } from "@/app/lib/store";
import apartmentDetails from "../../models/apartment";
import { getRequestSessionUser, isHostOrAdmin } from "@/app/lib/serverAuth";
import { NextResponse } from "next/server";

export async function GET(req) {
  try {
    const sessionUser = await getRequestSessionUser(req);
    if (!isHostOrAdmin(sessionUser)) {
      return NextResponse.json(
        { success: false, msg: "Host Studio authorization required." },
        { status: sessionUser ? 403 : 401 }
      );
    }

    const connected = await connectDB();
    if (!connected) {
      return NextResponse.json(getStore().apartments);
    }

    const apartments = await apartmentDetails.find({});
    return NextResponse.json(apartments);
  } catch (error) {
    console.error(error);
    return NextResponse.json([], { status: 500 });
  }
}
