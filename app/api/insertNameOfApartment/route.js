/** @format */

import connectDB from "@/app/lib/mongodb";
import Room from "../../models/roomDetails";  // Import the Room model
import { getRequestSessionUser, isHostOrAdmin } from "@/app/lib/serverAuth";
import { NextResponse } from "next/server";

export async function POST(req) {
  if (req.method === "POST") {
    try {
      const sessionUser = await getRequestSessionUser(req);
      if (!isHostOrAdmin(sessionUser)) {
        return NextResponse.json(
          { msg: "Host Studio authorization required." },
          { status: sessionUser ? 403 : 401 }
        );
      }
      const { nameOfApartment, roomName } = await req.json();
      const connected = await connectDB();
      if (!connected) {
        return NextResponse.json(
          { msg: "Service temporarily unavailable (database offline)" },
          { status: 503 }
        );
      }
      console.log("name Of Apartment", nameOfApartment, "Room Name", roomName);

      // Assuming there's a Room model with a nameOfApartment and roomName field
      await Room.updateMany({ roomName }, { $set: { nameOfApartment } });

      return NextResponse.json({
        msg: "Name of apartment saved successfully in room details",
      });
    } catch (error) {
      console.error(error.message);
      return NextResponse.json({
        msg: "Unable to save name of apartment in room details",
      });
    }
  } else {
    return NextResponse.json({ msg: "Method Not Allowed" });
  }
}
