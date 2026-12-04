/** @format */

import connectDB from "@/app/lib/mongodb";
import { getStore } from "@/app/lib/store";
import Booking from "../../models/bookedDates";
import { NextResponse } from "next/server";

function toPublicBookedDates(raw) {
  const b = typeof raw?.toObject === "function" ? raw.toObject() : { ...raw };
  return {
    _id: b._id,
    roomName: b.roomName,
    checkInDate: b.checkInDate,
    checkOutDate: b.checkOutDate,
    bookedDates: b.bookedDates || [],
    isBlocked: Boolean(b.isBlocked),
  };
}

export async function POST(req) {
  try {
    const { roomName } = await req.json();
    const connected = await connectDB();
    if (!connected) {
      const bookings = roomName
        ? getStore().bookings.filter((b) => b.roomName === roomName)
        : getStore().bookings;
      return NextResponse.json(bookings.map(toPublicBookedDates));
    }

    const query = roomName ? { roomName } : {};
    const bookings = await Booking.find(
      query,
      "roomName checkInDate checkOutDate bookedDates isBlocked"
    );
    return NextResponse.json((bookings || []).map(toPublicBookedDates));
  } catch (error) {
    console.error("getBookedDates error:", error);
    return NextResponse.json(getStore().bookings.map(toPublicBookedDates));
  }
}
