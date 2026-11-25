module.exports = async ({ services, config }) => {
    const management = services.organization.managementService;
    const system = await management.createSystem({ key: 'learning', name: 'תמר — למידה' });
    const environment = await management.createEnvironment({ systemId: system._id, key: 'service', name: 'שירות לעובד', ou: '707070' });
    const subEnvironment = await management.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: 'computing', name: 'מחשוב' });
    const scope = { systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id };
    const room = await management.createRoom({ ...scope, key: 'support', name: 'תמיכה' });
    const other = await management.createRoom({ ...scope, key: 'network', name: 'תקשורת' });
    const secondEnvironment = await management.createEnvironment({ systemId: system._id, key: 'operations', name: 'תפעול', ou: '707071' });
    const secondSubEnvironment = await management.createSubEnvironment({ systemId: system._id, environmentId: secondEnvironment._id, key: 'operations', name: 'תמיכת תפעול' });
    const secondScope = { systemId: system._id, environmentId: secondEnvironment._id, subEnvironmentId: secondSubEnvironment._id };
    const secondRoom = await management.createRoom({ ...secondScope, key: 'operations', name: 'תורנות' });
    const users = {}, grants = {};
    for (const [i, role] of ['ROOM_USER', 'ROOM_MANAGER', 'SYSTEM_ADMIN', 'ENVIRONMENT_ADMIN', 'SUPER_ADMIN', 'MIXED'].entries()) {
        const personalNumber = String(9070100 + i), subject = 'learning-' + role;
        const names = { ROOM_USER: 'דנה לוי', ROOM_MANAGER: 'יואב כהן', SYSTEM_ADMIN: 'מנהל תת־סביבה', ENVIRONMENT_ADMIN: 'מנהלת סביבה', SUPER_ADMIN: 'מנהל־על', MIXED: 'מנהלת בשני תפקידים' };
        const user = await services.userRepository.create({ externalIdentity: { provider: config.auth.providerKey, subject }, personalNumber, displayName: names[role], isActive: true });
        const effectiveRole = role === 'MIXED' ? 'ROOM_MANAGER' : role;
        const scopeType = { ROOM_USER: 'ROOM', ROOM_MANAGER: 'ROOM', SYSTEM_ADMIN: 'SUB_ENVIRONMENT', ENVIRONMENT_ADMIN: 'ENVIRONMENT', SUPER_ADMIN: 'SYSTEM' }[effectiveRole];
        const scopeId = { ROOM: room._id, SUB_ENVIRONMENT: subEnvironment._id, ENVIRONMENT: environment._id, SYSTEM: system._id }[scopeType];
        const grant = await services.membershipRepository.create({ userId: user._id, role: effectiveRole, scopeType, scopeId, systemId: system._id,
            ...(scopeType !== 'SYSTEM' ? { environmentId: environment._id } : {}),
            ...(['ROOM', 'SUB_ENVIRONMENT'].includes(scopeType) ? { subEnvironmentId: subEnvironment._id } : {}),
            ...(scopeType === 'ROOM' ? { roomId: room._id } : {}), isActive: true, assignedBy: user._id });
        if (['MIXED', 'ROOM_USER'].includes(role)) await services.membershipRepository.create({ userId: user._id, role: 'ROOM_USER', scopeType: 'ROOM', scopeId: other._id, ...scope, roomId: other._id, isActive: true, assignedBy: user._id });
        if (role === 'MIXED') await services.membershipRepository.create({ userId: user._id, role: 'ROOM_USER', scopeType: 'ROOM', scopeId: secondRoom._id, ...secondScope, roomId: secondRoom._id, isActive: true, assignedBy: user._id });
        users[role] = { user, personalNumber };
        grants[role] = grant;
    }
    const admin = users.SUPER_ADMIN.user._id;
    const defaults = (await services.settingsService.get(admin, String(room._id))).value;
    defaults.fields = [{ id: 'location', name: 'מיקום עמדה', type: 'text', group: 'room', active: true, visible: true, showInNewInquiry: true, required: true }];
    defaults.fields.push({id:'equipment',name:'ציוד',type:'select',group:'room',options:['מדפסת'],active:true,visible:true,showInNewInquiry:true}, {id:'model',name:'דגם',type:'select',group:'room',options:['דגם א'],parentId:'equipment',dependencyMap:{'מדפסת':['דגם א']},active:true,visible:true,showInNewInquiry:true});
    const { TEMPLATE } = require('../../tamar-server/src/modules/itzi/managedFields.js');
    const bindings = Object.fromEntries(TEMPLATE.map(({ sourceKey }, index) => [sourceKey, `fixture-itzi-${index}`]));
    defaults.fields.push(...TEMPLATE.map(({ sourceKey, name, type, maxLength }) => ({
        id: bindings[sourceKey], name, type, group: 'room', active: true, visible: true, required: false, maxLength
    })));
    await services.settingsService.save(admin, String(room._id), 0, defaults);
    await services.itziService.saveConfig(admin, String(environment._id), { subEnvironmentId: String(subEnvironment._id), roomId: String(room._id), expectedVersion: 0, bindings });
    const registration = await services.itziService.registerClient(admin, {
        name: 'חיבור בדיקת הדרכות', environmentIds: [String(environment._id)], scopes: ['intake:write']
    });
    const context = await services.itziService.authenticateWindowsConnection(registration.client.id, 'intake:write');
    const payload = require('../itzi/fixture.cjs').body({ environment });
    await services.itziService.ingest(context, payload, payload.externalRequestId);
    const createTicket = (target, subject) => services.tickets.ticketService.create(admin, { roomId: String(target._id), subject,
        description: 'נתון סינתטי לבדיקת מסכי העבודה', priority: 'HIGH', fieldValues: { customerId: '9070999', customerName: 'לקוחה לדוגמה', phone: '0500000000', location: 'עמדת הקבלה' } });
    const historical = await createTicket(room, 'פנייה סגורה להדרכה');
    await services.tickets.ticketService.close(admin, historical.id, historical.version, 'הטיפול הסתיים בסביבת הבדיקה');
    const incoming = await createTicket(other, 'העברה נכנסת להדרכה');
    await services.tickets.transferService.initiate(admin, incoming.id, incoming.version, { destinationRoomId: String(room._id), reason: 'בדיקת תצוגה' });
    const ticket = await createTicket(room, 'מדפסת הקבלה');
    return { system, environment, subEnvironment, room, other, secondEnvironment, secondRoom, users, grants, ticket };
};
