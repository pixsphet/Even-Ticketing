const mongoose = require('mongoose');
const QRCode = require('qrcode');

const ticketSchema = new mongoose.Schema({
    ticketNumber: {
        type: String,
        required: true
    },
    event: {
        type: mongoose.Schema.Types.ObjectId,
        required: [true, 'Event is required'],
        refPath: 'eventModel'
    },
    eventModel: {
        type: String,
        required: [true, 'Event model is required'],
        enum: ['Event', 'Movie', 'StagePlays', 'LiveOrchestra'],
        default: 'Event'
    },
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: [true, 'User is required']
    },
    purchaseDate: {
        type: Date,
        default: Date.now
    },
    price: {
        type: Number,
        required: [true, 'Price is required'],
        min: [0, 'Price cannot be negative']
    },
    pricingType: {
        type: String,
        enum: ['regular', 'student', 'senior', 'vip'],
        default: 'regular'
    },
    seatInfo: {
        section: String,
        row: String,
        seat: String,
        seatNumber: String
    },
    status: {
        type: String,
        enum: ['active', 'used', 'cancelled', 'refunded'],
        default: 'active'
    },
    qrCode: {
        data: String,
        image: String // Base64 encoded QR code image
    },
    // Ticket validation
    validation: {
        isUsed: {
            type: Boolean,
            default: false
        },
        usedAt: Date,
        usedBy: String, // Staff member who validated the ticket
        validationLocation: String
    },
    // Additional ticket details
    ticketDetails: {
        category: String, // movies, stage-plays, orchestra
        eventName: String,
        eventDate: Date,
        venue: String,
        organizer: String
    },
    // Refund information
    refund: {
        isRefundable: {
            type: Boolean,
            default: true
        },
        refundDeadline: Date,
        refundAmount: Number,
        refundReason: String,
        refundDate: Date
    }
}, {
    timestamps: true
});

// Indexes
ticketSchema.index({ ticketNumber: 1 }, { unique: true });
ticketSchema.index({ event: 1, eventModel: 1, user: 1 });
ticketSchema.index({ eventModel: 1 });
ticketSchema.index({ user: 1 });
ticketSchema.index({ status: 1 });

// Pre-save middleware to generate QR code
ticketSchema.pre('save', async function(next) {
    if (this.isNew) {
        try {
            // Generate QR code data
            const qrData = {
                ticketNumber: this.ticketNumber,
                eventId: this.event,
                eventModel: this.eventModel,
                userId: this.user,
                purchaseDate: this.purchaseDate
            };
            
            // Generate QR code image
            const qrCodeImage = await QRCode.toDataURL(JSON.stringify(qrData), {
                width: 200,
                margin: 2,
                color: {
                    dark: '#000000',
                    light: '#FFFFFF'
                }
            });
            
            this.qrCode = {
                data: JSON.stringify(qrData),
                image: qrCodeImage
            };
            
            next();
        } catch (error) {
            next(error);
        }
    } else {
        next();
    }
});

// Method to validate ticket
ticketSchema.methods.validateTicket = function(validatedBy, location) {
    this.validation.isUsed = true;
    this.validation.usedAt = new Date();
    this.validation.usedBy = validatedBy;
    this.validation.validationLocation = location;
    this.status = 'used';
    return this.save();
};

// Method to cancel ticket
ticketSchema.methods.cancelTicket = function(reason) {
    this.status = 'cancelled';
    this.refund.refundReason = reason;
    this.refund.refundDate = new Date();
    return this.save();
};

// Method to refund ticket
ticketSchema.methods.refundTicket = function(amount, reason) {
    this.status = 'refunded';
    this.refund.refundAmount = amount;
    this.refund.refundReason = reason;
    this.refund.refundDate = new Date();
    return this.save();
};

const populateEventDetails = async (tickets) => {
    const tasks = tickets.map(async (ticket) => {
        const modelName = ticket.eventModel || 'Event';
        if (!modelName || !ticket.event) {
            return ticket;
        }

        try {
            await ticket.populate({
                path: 'event',
                model: modelName,
                select: 'name date location organizer',
                populate: { path: 'organizer', select: 'name email' },
                options: { lean: false }
            });
        } catch (error) {
            console.warn(`Ticket populate failed for ${ticket.ticketNumber}:`, error.message);
        }

        return ticket;
    });

    await Promise.all(tasks);
    return tickets;
};

// Static method to get ticket statistics
ticketSchema.statics.getTicketStats = async function() {
    const totalTickets = await this.countDocuments();
    const activeTickets = await this.countDocuments({ status: 'active' });
    const usedTickets = await this.countDocuments({ status: 'used' });
    const cancelledTickets = await this.countDocuments({ status: 'cancelled' });
    const refundedTickets = await this.countDocuments({ status: 'refunded' });
    
    const totalRevenue = await this.aggregate([
        { $match: { status: { $in: ['active', 'used'] } } },
        { $group: { _id: null, total: { $sum: '$price' } } }
    ]);
    
    return {
        totalTickets,
        activeTickets,
        usedTickets,
        cancelledTickets,
        refundedTickets,
        totalRevenue: totalRevenue[0]?.total || 0
    };
};

// Static method to get tickets by event
ticketSchema.statics.getTicketsByEvent = async function(eventId, eventModel) {
    const query = { event: eventId };
    if (eventModel) {
        query.eventModel = eventModel;
    }

    const tickets = await this.find(query)
        .populate('user', 'name email')
        .sort({ purchaseDate: -1 });

    return populateEventDetails(tickets);
};

// Static method to get tickets by user
ticketSchema.statics.getTicketsByUser = async function(userId) {
    const tickets = await this.find({ user: userId })
        .sort({ purchaseDate: -1 });

    await populateEventDetails(tickets);
    return tickets;
};

// Static method to get tickets for multiple events (used in organizer dashboard)
ticketSchema.statics.getTicketsForEvents = async function(eventIds) {
    const tickets = await this.find({ event: { $in: eventIds } })
        .populate('user', 'name email')
        .sort({ purchaseDate: -1 });

    return populateEventDetails(tickets);
};

module.exports = mongoose.model('Ticket', ticketSchema);
