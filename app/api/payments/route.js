/** @format */

import connectDB from "@/app/lib/mongodb";
import { getStore } from "@/app/lib/store";
import Payment from "@/app/models/payment";
import Booking from "@/app/models/bookedDates";
import { getRequestSessionUser, isHostOrAdmin } from "@/app/lib/serverAuth";
import { NextResponse } from "next/server";

export async function GET(req) {
  try {
    const sessionUser = await getRequestSessionUser(req);
    if (!sessionUser) {
      return NextResponse.json(
        { success: false, msg: "Authentication required." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const requestedEmail = (searchParams.get("guestEmail") || "")
      .trim()
      .toLowerCase();
    const isAdmin = isHostOrAdmin(sessionUser);
    const effectiveEmail = isAdmin ? requestedEmail : sessionUser.email;

    const connected = await connectDB();
    if (!connected) {
      let payments = getStore().payments;
      if (effectiveEmail) {
        payments = payments.filter(
          (p) => (p.guestEmail || "").toLowerCase() === effectiveEmail
        );
      }
      return NextResponse.json(payments);
    }

    const query = {};
    if (effectiveEmail) query.guestEmail = effectiveEmail;
    const payments = await Payment.find(query).sort({ createdAt: -1 });
    return NextResponse.json(payments);
  } catch (error) {
    console.error("Get payments error:", error);
    return NextResponse.json(
      { success: false, msg: "Unable to load payments." },
      { status: 500 }
    );
  }
}

export async function PATCH(req) {
  try {
    const sessionUser = await getRequestSessionUser(req);
    if (!sessionUser) {
      return NextResponse.json(
        { success: false, msg: "Authentication required." },
        { status: 401 }
      );
    }

    const {
      paymentId,
      bookingId,
      action,
      method,
      last4,
      approvedBy = "Stephen Saidimu",
      approveImmediately = false,
    } = await req.json();

    if (!action || (!paymentId && !bookingId)) {
      return NextResponse.json(
        {
          success: false,
          msg: "Payment or booking reference and action are required.",
        },
        { status: 400 }
      );
    }

    const isAdmin = isHostOrAdmin(sessionUser);
    if ((action === "approve" || action === "refund") && !isAdmin) {
      return NextResponse.json(
        {
          success: false,
          msg: "Host or Super Admin authorization is required for this action.",
        },
        { status: 403 }
      );
    }

    if (approveImmediately && !isAdmin) {
      return NextResponse.json(
        {
          success: false,
          msg: "Only hosts can immediately approve payment access.",
        },
        { status: 403 }
      );
    }

    const connected = await connectDB();

    if (!connected) {
      const store = getStore();
      const target = store.payments.find(
        (p) =>
          (paymentId && p._id === paymentId) ||
          (bookingId && p.bookingId === bookingId)
      );
      if (!target) {
        return NextResponse.json(
          { success: false, msg: "Payment record not found." },
          { status: 404 }
        );
      }
      if (
        !isAdmin &&
        (target.guestEmail || "").toLowerCase() !== sessionUser.email
      ) {
        return NextResponse.json(
          { success: false, msg: "You do not have permission for this payment." },
          { status: 403 }
        );
      }

      const nowIso = new Date().toISOString();
      const approverName = approvedBy || sessionUser.name || sessionUser.username || "Host";
      const safeApprove = isAdmin ? Boolean(approveImmediately) : false;

      let updateFields = {};
      if (action === "approve") {
        updateFields = {
          status: "paid",
          hostApproved: true,
          approvedBy: approverName,
          approvedAt: nowIso,
        };
      } else if (action === "refund") {
        updateFields = {
          status: "refunded",
          hostApproved: false,
        };
      } else {
        updateFields = {
          status: "paid",
          hostApproved: safeApprove,
          ...(safeApprove ? { approvedBy: approverName, approvedAt: nowIso } : {}),
          ...(method ? { method } : {}),
          ...(last4 ? { last4: String(last4).replace(/\D/g, "").slice(-4) } : {}),
        };
      }

      let updatedPayment = null;
      store.payments = store.payments.map((p) => {
        if (p._id === target._id) {
          updatedPayment = { ...p, ...updateFields };
          return updatedPayment;
        }
        return p;
      });

      const targetBookingId = updatedPayment?.bookingId || bookingId;
      if (targetBookingId) {
        store.bookings = store.bookings.map((b) =>
          b._id === targetBookingId
            ? {
                ...b,
                paymentStatus: updateFields.status,
                hostApproved: Boolean(updateFields.hostApproved),
                ...(updateFields.approvedBy
                  ? {
                      approvedBy: updateFields.approvedBy,
                      approvedAt: updateFields.approvedAt,
                    }
                  : {}),
                ...(method ? { paymentMethod: method } : {}),
              }
            : b
        );
      }

      return NextResponse.json({
        success: true,
        msg:
          action === "approve"
            ? "Payment approved! Keybox & Wi-Fi details released to guest."
            : action === "refund"
            ? "Payment marked as refunded and access revoked."
            : safeApprove
            ? "Payment confirmed & check-in access sent to guest."
            : "Payment submitted! Awaiting host verification to unlock check-in access.",
        data: updatedPayment,
      });
    }

    const filter = paymentId ? { _id: String(paymentId) } : { bookingId: String(bookingId) };
    const existing = await Payment.findOne(filter);
    if (!existing) {
      return NextResponse.json(
        { success: false, msg: "Payment record not found." },
        { status: 404 }
      );
    }

    if (
      !isAdmin &&
      (existing.guestEmail || "").toLowerCase() !== sessionUser.email
    ) {
      return NextResponse.json(
        { success: false, msg: "You do not have permission for this payment." },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const approverName = approvedBy || sessionUser.name || sessionUser.username || "Host";
    const safeApprove = isAdmin ? Boolean(approveImmediately) : false;

    let updateFields = {};
    if (action === "approve") {
      updateFields = {
        status: "paid",
        hostApproved: true,
        approvedBy: approverName,
        approvedAt: nowIso,
      };
    } else if (action === "refund") {
      updateFields = {
        status: "refunded",
        hostApproved: false,
      };
    } else {
      updateFields = {
        status: "paid",
        hostApproved: safeApprove,
        ...(safeApprove ? { approvedBy: approverName, approvedAt: nowIso } : {}),
        ...(method ? { method } : {}),
        ...(last4 ? { last4: String(last4).replace(/\D/g, "").slice(-4) } : {}),
      };
    }

    const updatedPayment = await Payment.findByIdAndUpdate(
      existing._id,
      updateFields,
      { new: true }
    );

    if (updatedPayment?.bookingId) {
      await Booking.findByIdAndUpdate(updatedPayment.bookingId, {
        paymentStatus: updateFields.status,
        hostApproved: Boolean(updateFields.hostApproved),
        ...(updateFields.approvedBy
          ? {
              approvedBy: updateFields.approvedBy,
              approvedAt: updateFields.approvedAt,
            }
          : {}),
        ...(method ? { paymentMethod: method } : {}),
      });
    }

    return NextResponse.json({
      success: true,
      msg:
        action === "approve"
          ? "Payment approved! Keybox & Wi-Fi details released to guest."
          : action === "refund"
          ? "Payment marked as refunded and access revoked."
          : safeApprove
          ? "Payment confirmed & check-in access sent to guest."
          : "Payment submitted! Awaiting host verification to unlock check-in access.",
      data: updatedPayment,
    });
  } catch (error) {
    console.error("Update payment error:", error);
    return NextResponse.json(
      { success: false, msg: "Unable to update payment." },
      { status: 500 }
    );
  }
}
