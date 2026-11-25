module.exports = ({ learningService }) => ({
    tour: async (req, res) => res.json({ success: true, data: await learningService.tour(req.user._id, req.query) }),
    save: async (req, res) => res.json({ success: true, data: await learningService.save(req.user._id, req.query, req.body) })
});
