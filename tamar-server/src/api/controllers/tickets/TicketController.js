const setTicketHeaders = (response, version) => {
    response.setHeader('Cache-Control', 'no-store');
    if (version) response.setHeader('ETag', `"${version}"`);
};
class TicketController {
    constructor({ ticketService }) { this.ticketService = ticketService; }
    recommendAssignment = async (request,response) => {
        const data=await this.ticketService.recommendAssignment(request.user._id,request.ticketReservationInput.roomId);
        setTicketHeaders(response);
        response.json({success:true,data});
    };
    reserveNumber = async (request, response) => {
        const data = await this.ticketService.reserveNumber(
            request.user._id,
            request.ticketReservationInput.roomId
        );
        setTicketHeaders(response);
        response.status(201).json({ success: true, data });
    };
    create = async (request, response) => {
        const data = await this.ticketService.create(request.user._id, request.ticketInput);
        setTicketHeaders(response, data.version);
        response.status(201).json({ success: true, data });
    };
    creationTargets = async (request, response) => {
        const { roomId } = request.creationTarget;
        setTicketHeaders(response);
        response.json({ success: true, data: await this.ticketService.creationTargets(request.user._id, roomId) });
    };
    creationTargetSettings = async (request, response) => {
        const { roomId, destinationRoomId } = request.creationTarget;
        setTicketHeaders(response);
        response.json({ success: true, data: await this.ticketService.creationTargetSettings(request.user._id, roomId, destinationRoomId) });
    };
    list = async (request, response) => {
        setTicketHeaders(response);
        response.json({ success: true, data: await this.ticketService.list(request.user._id, request.ticketQuery) });
    };
    get = async (request, response) => {
        const data = await this.ticketService.get(request.user._id, request.ticketId);
        setTicketHeaders(response, data.version);
        response.json({ success: true, data });
    };
    update = async (request, response) => {
        const data = await this.ticketService.update(request.user._id, request.ticketId, request.expectedTicketVersion, request.ticketInput);
        setTicketHeaders(response, data.version);
        response.json({ success: true, data });
    };
    close = async (request, response) => {
        const data = await this.ticketService.close(request.user._id, request.ticketId, request.expectedTicketVersion, request.ticketInput.closureSummary, request.ticketInput.treatmentReport);
        setTicketHeaders(response, data.version);
        response.json({ success: true, data });
    };
    reopen = async (request, response) => {
        const data = await this.ticketService.reopen(
            request.user._id,
            request.ticketId,
            request.expectedTicketVersion
        );
        setTicketHeaders(response, data.version);
        response.json({ success: true, data });
    };
    history = async (request, response) => {
        setTicketHeaders(response);
        response.json({ success: true, data: await this.ticketService.history(request.user._id, request.ticketId, request.ticketQuery) });
    };
    notificationStatus = async (request, response) => {
        setTicketHeaders(response);
        response.json({ success: true, data: await this.ticketService.notificationStatus(request.user._id, request.ticketId) });
    };
    retryNotification = async (request, response) => {
        setTicketHeaders(response);
        response.json({ success: true, data: await this.ticketService.retryNotification(request.user._id, request.ticketId, request.notificationId) });
    };
}

module.exports = TicketController;
