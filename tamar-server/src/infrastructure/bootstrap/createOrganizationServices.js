const EnvironmentRepository = require('../../modules/organization/repositories/EnvironmentRepository.js');
const RoomRepository = require('../../modules/organization/repositories/RoomRepository.js');
const SubEnvironmentRepository = require('../../modules/organization/repositories/SubEnvironmentRepository.js');
const SystemRepository = require('../../modules/organization/repositories/SystemRepository.js');
const MongoHierarchyAdapter = require('../../modules/organization/services/MongoHierarchyAdapter.js');
const OrganizationHierarchyService = require('../../modules/organization/services/OrganizationHierarchyService.js');
const OrganizationIntegrityService = require('../../modules/organization/services/OrganizationIntegrityService.js');
const OrganizationLifecycleService = require('../../modules/organization/services/OrganizationLifecycleService.js');
const OrganizationManagementService = require('../../modules/organization/services/OrganizationManagementService.js');

const createOrganizationServices = () => {
    const systemRepository = new SystemRepository();
    const environmentRepository = new EnvironmentRepository();
    const subEnvironmentRepository = new SubEnvironmentRepository();
    const roomRepository = new RoomRepository();
    const repositories = { systemRepository, environmentRepository, subEnvironmentRepository, roomRepository };
    const integrityService = new OrganizationIntegrityService(repositories);
    const hierarchyService = new OrganizationHierarchyService({
        integrityService,
        environmentRepository,
        subEnvironmentRepository,
        roomRepository
    });
    const hierarchyAdapter = new MongoHierarchyAdapter({ hierarchyService, ...repositories });
    const managementService = new OrganizationManagementService({ ...repositories, integrityService });
    const lifecycleService = new OrganizationLifecycleService({ ...repositories, integrityService });

    return {
        ...repositories,
        integrityService,
        hierarchyService,
        hierarchyAdapter,
        managementService,
        lifecycleService
    };
};

module.exports = createOrganizationServices;
