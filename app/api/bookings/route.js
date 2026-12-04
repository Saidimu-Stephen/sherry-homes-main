/** @format */

import connectDB from "@/app/lib/mongodb";
import { getStore, toDateKey } from "@/app/lib/store";
import Booking from "../../models/bookedDates";
import Payment from "../../models/payment";
import ApartmentDetails from "../../models/apartment";
import Room from "../../models/roomDetails";
import {
  convertUsdToKes,
  getUsdToKesRate,
  isCardConfigured,
  validateCardInput,
} from "@/app/lib/paymentGateways";
import { getRequestSessionUser, isHostOrAdmin } from "@/app/lib/serverAuth";
import { NextResponse } from "next/server";
import mongoose from "mongoose";

const CLEANING_FEE = 25;
const SERVICE_FEE = 20;

function buildRequestedDayKeys(checkInDate, checkOutDate, myBookingDates) {
  if (Array.isArray(myBookingDates) && myBookingDates.length > 0) {
    return Array.from(
      new Set(myBookingDates.map((d) => toDateKey(d)).filter(Boolean))
    );
  }
  const startKey = toDateKey(checkInDate);
  const endKey = toDateKey(checkOutDate);
  if (!startKey || !endKey) return [];
  const cursor = new Date(`${startKey}T00:00:00.000Z`);
  const end = new Date(`${endKey}T00:00:00.000Z`);
  const keys = [];
  while (cursor < end) {
    keys.push(toDateKey(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
}

function toPublicCalendarBooking(raw) {
  const b = typeof raw.toObject === "function" ? raw.toObject() : { ...raw };
  return {
    _id: b._id,
    roomName: b.roomName,
    apartmentName: b.apartmentName || "",
    checkInDate: b.checkInDate,
    checkOutDate: b.checkOutDate,
    bookedDates: b.bookedDates || [],
    isBlocked: Boolean(b.isBlocked),
  };
}

function enrichBookingsWithAccess(bookings, apartments, includeAccess) {
  const aptMap = new Map();
  (apartments || []).forEach((a) => {
    if (a.apartmentName) aptMap.set(a.apartmentName, a);
  });

  return bookings.map((raw) => {
    const b = typeof raw.toObject === "function" ? raw.toObject() : { ...raw };
    const apt = aptMap.get(b.apartmentName);
    const isUnlocked =
      includeAccess &&
      !b.isBlocked &&
      b.paymentStatus === "paid" &&
      Boolean(b.hostApproved);

    return {
      ...b,
      hostName: apt?.hostName || "Stephen Saidimu",
      hostAvatar: apt?.hostAvatar || "/images/avatars/host-stephen.jpg",
      ...(isUnlocked && apt
        ? {
            accessDetails: {
              keyboxCode: apt.keyboxCode || "4829#",
              keyboxInstructions:
                apt.keyboxInstructions ||
                "Smart lockbox beside entrance door. Enter code + # to retrieve keycard.",
              wifiName: apt.wifiName || "TavaniHomes-Fiber-5G",
              wifiPassword: apt.wifiPassword || "WelcomeStay2026",
              approvedBy: b.approvedBy || apt.hostName || "Stephen Saidimu",
            },
          }
        : {}),
    };
  });
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const roomName = searchParams.get("roomName");
    const requestedEmail = (searchParams.get("guestEmail") || "")
      .trim()
      .toLowerCase();
    const includeAccess = searchParams.get("includeAccess") === "true";

    const sessionUser = await getRequestSessionUser(req);
    const isAdmin = isHostOrAdmin(sessionUser);

    if ((includeAccess || requestedEmail) && !sessionUser) {
      return NextResponse.json(
        { success: false, msg: "Authentication required." },
        { status: 401 }
      );
    }

    const effectiveEmail =
      !isAdmin && sessionUser && (includeAccess || requestedEmail)
        ? sessionUser.email
        : requestedEmail;

    const connected = await connectDB();
    if (!connected) {
      const store = getStore();
      let list = store.bookings;
      if (roomName) {
        list = list.filter((b) => b.roomName === roomName);
      }
      if (effectiveEmail) {
        list = list.filter(
          (b) => (b.guestEmail || "").toLowerCase() === effectiveEmail
        );
      }
      if (!isAdmin && !effectiveEmail) {
        return NextResponse.json(list.map(toPublicCalendarBooking));
      }
      return NextResponse.json(
        enrichBookingsWithAccess(list, store.apartments, includeAccess)
      );
    }

    const query = {};
    if (roomName) query.roomName = roomName;
    if (effectiveEmail) query.guestEmail = effectiveEmail;

    if (!isAdmin && !effectiveEmail) {
      const bookings = await Booking.find(
        query,
        "roomName apartmentName checkInDate checkOutDate bookedDates isBlocked"
      ).sort({ checkInDate: 1 });
      return NextResponse.json(bookings.map(toPublicCalendarBooking));
    }

    const [bookings, apartments] = await Promise.all([
      Booking.find(query).sort({ checkInDate: 1 }),
      includeAccess
        ? ApartmentDetails.find({})
        : ApartmentDetails.find({}, "apartmentName hostName hostAvatar"),
    ]);

    return NextResponse.json(
      enrichBookingsWithAccess(bookings, apartments, includeAccess)
    );
  } catch (error) {
    console.error("Get bookings error:", error);
    return NextResponse.json([], { status: 500 });
  }
}

export async function POST(req) {
  try {
    const sessionUser = await getRequestSessionUser(req);
    if (!sessionUser) {
      return NextResponse.json(
        { msg: ["Please sign in to create a booking."], success: false },
        { status: 401 }
      );
    }

    const {
      checkInDate,
      checkOutDate,
      roomName,
      apartmentName = "",
      guestName = "Guest",
      guestEmail = "",
      guestAvatar = "",
      paymentMethod = "mpesa",
      last4 = "",
      cardNumber = "",
      cardExpiry = "",
      cardCvc = "",
      isBlocked = false,
      notes = "",
      myBookingDates,
    } = await req.json();

    const isAdmin = isHostOrAdmin(sessionUser);
    if (isBlocked && !isAdmin) {
      return NextResponse.json(
        {
          msg: ["Only Studio hosts or managers can create maintenance blocks."],
          success: false,
        },
        { status: 403 }
      );
    }

    if (!checkInDate || !checkOutDate || !roomName) {
      return NextResponse.json(
        {
          msg: ["Check-in, check-out, and suite selection are required."],
          success: false,
        },
        { status: 400 }
      );
    }

    if (!isBlocked && !["mpesa", "card"].includes(paymentMethod)) {
      return NextResponse.json(
        {
          msg: ["Only M-Pesa and Card payment methods are currently accepted."],
          success: false,
        },
        { status: 400 }
      );
    }

    const dayKeys = buildRequestedDayKeys(
      checkInDate,
      checkOutDate,
      myBookingDates
    );

    if (dayKeys.length === 0) {
      return NextResponse.json(
        {
          msg: ["Check-out date must be at least 1 night after check-in."],
          success: false,
        },
        { status: 400 }
      );
    }

    let resolvedLast4 = String(last4 || "").replace(/\D/g, "").slice(-4);
    if (!isBlocked && paymentMethod === "card" && !isCardConfigured() && cardNumber) {
      const cardInfo = validateCardInput({
        cardNumber,
        expiry: cardExpiry,
        cvc: cardCvc,
      });
      resolvedLast4 = cardInfo.last4;
    }

    const isoDates = dayKeys.map((k) =>
      new Date(`${k}T00:00:00.000Z`).toISOString()
    );
    const newDaySet = new Set(dayKeys);
    const nights = dayKeys.length;

    const connected = await connectDB();

    // Server-side authoritative room & price lookup
    let roomDoc = null;
    if (!connected) {
      roomDoc = getStore().rooms.find((r) => r.roomName === roomName);
    } else {
      roomDoc = await Room.findOne({ roomName });
    }

    if (!roomDoc) {
      return NextResponse.json(
        { msg: ["Selected suite was not found."], success: false },
        { status: 404 }
      );
    }

    const nightlyRate = Math.max(1, Number(roomDoc.price) || 100);
    const authoritativeSubtotal = nights * nightlyRate;
    const authoritativeTotal = isBlocked
      ? 0
      : authoritativeSubtotal + CLEANING_FEE + SERVICE_FEE;
    const resolvedApartmentName =
      apartmentName || roomDoc.nameOfApartment || "";

    const effectiveGuestEmail =
      isAdmin && guestEmail
        ? guestEmail.trim().toLowerCase()
        : sessionUser.email || guestEmail.trim().toLowerCase();

    const paymentStatus = isBlocked ? "blocked" : "pending";
    const providerName =
      paymentMethod === "mpesa" ? "mpesa_daraja" : "card_gateway";
    const isKesMethod = paymentMethod === "mpesa";
    const exchangeRate = isKesMethod ? getUsdToKesRate() : 1;
    const chargedCurrency = isKesMethod ? "KES" : "USD";
    const chargedAmount = isKesMethod
      ? convertUsdToKes(authoritativeTotal, exchangeRate)
      : authoritativeTotal;

    if (!connected) {
      const store = getStore();
      const conflictBooking = store.bookings
        .filter((b) => b.roomName === roomName)
        .find((b) =>
          (b.bookedDates || []).some((d) => newDaySet.has(toDateKey(d)))
        );

      if (conflictBooking) {
        return NextResponse.json(
          {
            msg: [
              `Double booking prevented: ${roomName} is already reserved during ${dayKeys[0]} – ${toDateKey(
                checkOutDate
              )}.`,
            ],
            success: false,
          },
          { status: 409 }
        );
      }

      const bookingId = `bk-${Date.now()}`;
      const created = {
        _id: bookingId,
        checkInDate: isoDates[0],
        checkOutDate: new Date(`${toDateKey(checkOutDate)}T00:00:00.000Z`).toISOString(),
        roomName,
        apartmentName: resolvedApartmentName,
        guestName: isBlocked ? "Host Maintenance Block" : guestName || "Guest",
        guestEmail: effectiveGuestEmail,
        guestAvatar: guestAvatar || "/images/avatars/guest-amina.jpg",
        nights,
        totalPrice: authoritativeTotal,
        paymentStatus,
        hostApproved: false,
        approvedBy: "",
        paymentMethod: isBlocked ? "host_block" : paymentMethod,
        isBlocked: Boolean(isBlocked),
        notes,
        bookedDates: isoDates,
        createdAt: new Date().toISOString(),
      };
      store.bookings.unshift(created);

      let paymentRecord = null;
      if (!isBlocked) {
        paymentRecord = {
          _id: `pay-${Date.now()}`,
          bookingId,
          roomName,
          apartmentName: resolvedApartmentName,
          guestName: guestName || "Guest",
          guestEmail: effectiveGuestEmail,
          guestAvatar: guestAvatar || "/images/avatars/guest-amina.jpg",
          nights,
          subtotal: authoritativeSubtotal,
          cleaningFee: CLEANING_FEE,
          serviceFee: SERVICE_FEE,
          amount: authoritativeTotal,
          currency: "USD",
          chargedCurrency,
          chargedAmount,
          exchangeRate,
          method: paymentMethod,
          provider: providerName,
          gatewayMode: "direct",
          gatewayStatus: "awaiting_customer",
          checkoutRequestId: "",
          externalTransactionId: "",
          payerPhone: "",
          last4: resolvedLast4 || "",
          reference: `TH-PAY-${Math.floor(1000 + Math.random() * 9000)}`,
          status: "pending",
          hostApproved: false,
          approvedBy: "",
          createdAt: new Date().toISOString(),
        };
        store.payments.unshift(paymentRecord);
      }

      return NextResponse.json({
        msg: [
          isBlocked
            ? "Dates blocked on calendar."
            : "Reservation created. Complete payment to lock your check-in access.",
        ],
        success: true,
        data: created,
        payment: paymentRecord,
      });
    }

    const existingBookings = await Booking.find({ roomName });
    const hasConflict = existingBookings.some((b) =>
      (b.bookedDates || []).some((d) => newDaySet.has(toDateKey(d)))
    );

    if (hasConflict) {
      return NextResponse.json(
        {
          msg: [
            `Double booking prevented: ${roomName} already has an overlapping reservation.`,
          ],
          success: false,
        },
        { status: 409 }
      );
    }

    const created = await Booking.create({
      checkInDate: isoDates[0],
      checkOutDate: new Date(`${toDateKey(checkOutDate)}T00:00:00.000Z`).toISOString(),
      roomName,
      apartmentName: resolvedApartmentName,
      guestName: isBlocked ? "Host Maintenance Block" : guestName || "Guest",
      guestEmail: effectiveGuestEmail,
      guestAvatar: guestAvatar || "/images/avatars/guest-amina.jpg",
      nights,
      totalPrice: authoritativeTotal,
      paymentStatus,
      hostApproved: false,
      approvedBy: "",
      paymentMethod: isBlocked ? "host_block" : paymentMethod,
      isBlocked: Boolean(isBlocked),
      notes,
      bookedDates: isoDates,
    });

    let paymentRecord = null;
    if (!isBlocked) {
      paymentRecord = await Payment.create({
        bookingId: String(created._id),
        roomName,
        apartmentName: resolvedApartmentName,
        guestName: guestName || "Guest",
        guestEmail: effectiveGuestEmail,
        guestAvatar: guestAvatar || "/images/avatars/guest-amina.jpg",
        nights,
        subtotal: authoritativeSubtotal,
        cleaningFee: CLEANING_FEE,
        serviceFee: SERVICE_FEE,
        amount: authoritativeTotal,
        currency: "USD",
        chargedCurrency,
        chargedAmount,
        exchangeRate,
        method: paymentMethod,
        provider: providerName,
        gatewayMode: "direct",
        gatewayStatus: "awaiting_customer",
        checkoutRequestId: "",
        externalTransactionId: "",
        payerPhone: "",
        last4: resolvedLast4 || "",
        reference: `TH-PAY-${Math.floor(1000 + Math.random() * 9000)}`,
        status: "pending",
        hostApproved: false,
        approvedBy: "",
      });
    }

    return NextResponse.json({
      msg: [
        isBlocked
          ? "Dates blocked on calendar."
          : "Reservation created. Complete payment to lock your check-in access.",
      ],
      success: true,
      data: created,
      payment: paymentRecord,
    });
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) {
      const errorList = Object.values(error.errors).map((e) => e.message);
      return NextResponse.json(
        { msg: errorList, success: false },
        { status: 400 }
      );
    }
    console.error("POST bookings error:", error);
    return NextResponse.json(
      { msg: [error?.message || "Unable to complete booking."], success: false },
      { status: 400 }
    );
  }
}

export async function DELETE(req) {
  try {
    const sessionUser = await getRequestSessionUser(req);
    if (!sessionUser) {
      return NextResponse.json(
        { msg: "Authentication required to cancel bookings.", success: false },
        { status: 401 }
      );
    }

    const { id } = await req.json();
    if (!id) {
      return NextResponse.json(
        { msg: "Booking ID is required.", success: false },
        { status: 400 }
      );
    }

    const isAdmin = isHostOrAdmin(sessionUser);
    const connected = await connectDB();

    if (!connected) {
      const store = getStore();
      const target = store.bookings.find((b) => b._id === id);
      if (!target) {
        return NextResponse.json(
          { msg: "Booking not found.", success: false },
          { status: 404 }
        );
      }
      if (
        !isAdmin &&
        (target.guestEmail || "").toLowerCase() !== sessionUser.email
      ) {
        return NextResponse.json(
          { msg: "You are not authorized to cancel this booking.", success: false },
          { status: 403 }
        );
      }

      store.bookings = store.bookings.filter((b) => b._id !== id);
      store.payments = store.payments.map((p) =>
        p.bookingId === id && p.status === "paid"
          ? { ...p, status: "refunded", hostApproved: false }
          : p
      );
      return NextResponse.json({
        msg: target.isBlocked
          ? "Blocked dates released back to free inventory."
          : "Booking cancelled and dates released.",
        success: true,
      });
    }

    const target = await Booking.findById(id);
    if (!target) {
      return NextResponse.json(
        { msg: "Booking not found.", success: false },
        { status: 404 }
      );
    }
    if (
      !isAdmin &&
      (target.guestEmail || "").toLowerCase() !== sessionUser.email
    ) {
      return NextResponse.json(
        { msg: "You are not authorized to cancel this booking.", success: false },
        { status: 403 }
      );
    }

    await Booking.findByIdAndDelete(id);
    await Payment.updateMany(
      { bookingId: String(id), status: "paid" },
      { status: "refunded", hostApproved: false }
    );

    return NextResponse.json({
      msg: target.isBlocked
        ? "Blocked dates released back to free inventory."
        : "Booking cancelled and dates released.",
      success: true,
    });
  } catch (error) {
    console.error("Delete booking error:", error);
    return NextResponse.json(
      { msg: "Unable to cancel booking.", success: false },
      { status: 500 }
    );
  }
}
