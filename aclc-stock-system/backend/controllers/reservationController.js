const Reservation = require("../models/reservation");
const Notification = require("../models/notification");
const { sendPickupEmail } = require("../utils/email");

exports.createReservation = async (req, res) => {
  try {
    const reservation = await Reservation.create({
      productId: req.body.productId,
      profileId: req.body.profileId,
      size: req.body.size,
      quantity: req.body.quantity,
      created_at: req.body.created_at,
      status: req.body.status,
      paymentMethod: req.body.paymentMethod,
      paymentStatus: req.body.paymentStatus,
      gcashRef: req.body.gcashRef,
      note: req.body.note,
    });
    res.status(201).json(reservation);
  } catch (error) {
    console.error("Error creating reservation:", error);
    res.status(500).json({ error: error.message });
  }
};

exports.getAllReservations = async (req, res) => {
  try {
    const reservations = await Reservation.find()
      .populate("productId", "item_name item_sizes")
      .populate("profileId", "name email");
    res.json(reservations);
  } catch (error) {
    console.error("Error fetching reservations:", error);
    res.status(500).json({ error: error.message });
  }
};

exports.getMyReservation = async (req, res) => {
  try {
    const reservation = await Reservation.find({
      profileId: req.params.profileId,
    })
      .populate("productId", "item_name item_sizes item_price")
      .populate("profileId", "name email");

    res.json(reservation);
  } catch (error) {
    console.error("Error fetching reservations:", error);
    res.status(500).json({ error: error.message });
  }
};

exports.updateReservation = async (req, res) => {
  try {
    const reservation = await Reservation.findById(req.params.id)
      .populate("profileId", "name email")
      .populate("productId", "item_name");

    if (!reservation) {
      return res.status(404).json({ error: "Reservation not found" });
    }

    const oldStatus = reservation.status;
    const { status, paymentStatus } = req.body;

    if (status !== undefined) {
      reservation.status = status;
    }

    if (paymentStatus !== undefined) {
      reservation.paymentStatus = paymentStatus;
    }

    if (oldStatus !== reservation.status) {
      if (["Claimed", "Cancelled"].includes(reservation.status)) {
        reservation.statusChangedAt = new Date();
      } else {
        reservation.statusChangedAt = null;
      }
    }

    // Save the reservation first. This is the primary operation.
    await reservation.save();

    let emailSent = null;
    let notificationCreated = false;

    if (
      oldStatus !== "Ready for Pickup" &&
      reservation.status === "Ready for Pickup"
    ) {
      const profile = reservation.profileId;
      const product = reservation.productId;

      if (profile && product) {
        const message = `Your reservation for ${product.item_name} is ready for pickup.`;

        // A notification failure must not undo the saved status.
        try {
          await Notification.create({
            profileId: profile._id,
            title: "Reservation Ready",
            message,
            isRead: false,
          });

          notificationCreated = true;
        } catch (error) {
          console.error(
            "Reservation saved, but notification creation failed:",
            error,
          );
        }

        // Email failure must not turn a successful status update into a 500.
        if (profile.email) {
          try {
            await sendPickupEmail(
              profile.email,
              profile.name,
              product.item_name,
            );

            emailSent = true;
          } catch (error) {
            emailSent = false;
            console.error("Reservation saved, but pickup email failed:", error);
          }
        } else {
          emailSent = false;
          console.warn(
            "Reservation saved, but the student has no email address.",
          );
        }

        // Notify connected clients when Socket.IO is available.
        if (req.io) {
          req.io.to(profile._id.toString()).emit("reservation-ready", {
            reservationId: reservation._id,
            message,
          });
        }
      } else {
        console.warn(
          "Reservation saved as Ready for Pickup, but its student or product is missing.",
        );
        emailSent = false;
      }
    }

    // Return the saved reservation even if email delivery failed.
    return res.status(200).json({
      ...reservation.toObject(),
      emailSent,
      notificationCreated,
    });
  } catch (error) {
    console.error("Error updating reservation:", error);

    return res.status(500).json({
      error: error.message,
    });
  }
};

exports.cancelReservation = async (req, res) => {
  try {
    const reservation = await Reservation.findById(req.params.id);

    if (!reservation) {
      return res.status(404).json({ error: "Reservation not found" });
    }

    reservation.status = "Cancelled";
    reservation.statusChangedAt = new Date();

    await reservation.save();

    res.json({ message: "Reservation cancelled successfully" });
  } catch (error) {
    console.error("Error cancelling reservation:", error);
    res.status(500).json({ error: "Failed to cancel reservation" });
  }
};
