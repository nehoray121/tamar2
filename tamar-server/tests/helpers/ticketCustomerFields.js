// Canonical fixed customer controls are mandatory for new tickets. Keep these
// synthetic fixture values separate from the authenticated technician identity.
module.exports = (extra = {}) => extra && typeof extra === 'object' && !Array.isArray(extra)
    ? { customerId: '00012345', customerName: 'Synthetic customer', phone: '0500000000', ...extra }
    : extra;
