/** @format */

import connectDB from "@/app/lib/mongodb";

import hotelDetails from "../../models/hotelDetails";
import { getRequestSessionUser, isHostOrAdmin } from "@/app/lib/serverAuth";
import { NextResponse } from "next/server";
import mongoose from "mongoose";

export async function POST(req) {
  const sessionUser = await getRequestSessionUser(req);
  if (!isHostOrAdmin(sessionUser)) {
    return NextResponse.json(
      { msg: ["Host Studio authorization required."], success: false },
      { status: sessionUser ? 403 : 401 }
    );
  }

  const {
    hotelName,
    selectedRoomType,
    description,
    roomServices,
    mainImage,
    images,
    // Add other fields as needed
  } = await req.json();

  try {
    const connected = await connectDB();
    if (!connected) {
      return NextResponse.json(
        { msg: ["Service temporarily unavailable (database offline)"], success: false },
        { status: 503 }
      );
    }

    // Create a new hotel entry with the provided data
    await hotelDetails.create({
      hotelName,
      selectedRoomType,
      description,
      roomServices,
      mainImage,
      images,
      // Add other fields as needed
    });

    return NextResponse.json({
      msg: ["Hotel details submitted successfully"],
      success: true,
    });
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) {
      let errorList = [];
      for (let e in error.errors) {
        errorList.push(error.errors[e].message);
      }
      console.log(errorList);
      return NextResponse.json({ msg: errorList });
    } else {
      return NextResponse.json({ msg: ["Unable to submit hotel details."] });
    }
  }
}
