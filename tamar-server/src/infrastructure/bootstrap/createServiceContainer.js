const AccessTokenVerifier = require('../../shared/auth/AccessTokenVerifier.js');
const AuthenticatedIdentityService = require('../../shared/auth/AuthenticatedIdentityService.js');
const IdentityClaimsMapper = require('../../shared/auth/IdentityClaimsMapper.js');
const PersonalNumberService = require('../../shared/auth/PersonalNumberService.js');
const AccessRequestRepository = require('../../modules/accessRequests/repositories/AccessRequestRepository.js');
const OrganizationMembershipRepository = require('../../modules/memberships/repositories/OrganizationMembershipRepository.js');
const UserRepository = require('../../modules/users/repositories/UserRepository.js');
const { lockUserLifecycle } = require('../../modules/users/services/UserLifecycleService.js');
const { appendCentralAudit } = require('../../shared/auth/authorization/centralAudit.js');
const OrganizationSetting = require('../../modules/settings/models/OrganizationSetting.js');
const AccessRequestApprovalPolicy = require('../../modules/accessRequests/services/AccessRequestApprovalPolicy.js');
const AccessRequestOptionsService = require('../../modules/accessRequests/services/AccessRequestOptionsService.js');
const AccessRequestService = require('../../modules/accessRequests/services/AccessRequestService.js');
const IdentityRequestThrottle = require('../../modules/accessRequests/services/IdentityRequestThrottle.js');
const AuthorizationService = require('../../shared/auth/authorization/AuthorizationService.js');
const HierarchyIntegrityService = require('../../shared/auth/authorization/HierarchyIntegrityService.js');
const OrganizationHierarchyAuthorizationService = require('../../shared/auth/authorization/OrganizationHierarchyAuthorizationService.js');
const ScopeResolver = require('../../shared/auth/authorization/ScopeResolver.js');
const MembershipService = require('../../modules/memberships/services/MembershipService.js');
const ProtectedRoleAssignmentService = require('../../modules/memberships/services/ProtectedRoleAssignmentService.js');
const createOrganizationServices = require('./createOrganizationServices.js');
const OrganizationHierarchyMutationService = require('../../modules/organization/services/OrganizationHierarchyMutationService.js');
const OrganizationRealtimePublisher = require('../../modules/organization/services/OrganizationRealtimePublisher.js');
const AccessFlowRealtimePublisher = require('../../modules/accessRequests/services/AccessFlowRealtimePublisher.js');

const TicketAssignmentController = require('../../api/controllers/tickets/TicketAssignmentController.js');
const TicketController = require('../../api/controllers/tickets/TicketController.js');
const TicketAssignmentRepository = require('../../modules/tickets/repositories/TicketAssignmentRepository.js');
const TicketHistoryRepository = require('../../modules/tickets/repositories/TicketHistoryRepository.js');
const TicketRepository = require('../../modules/tickets/repositories/TicketRepository.js');
const TicketSequenceRepository = require('../../modules/tickets/repositories/TicketSequenceRepository.js');
const TicketNumberReservationRepository = require('../../modules/tickets/repositories/TicketNumberReservationRepository.js');
const MongoTransactionRunner = require('../database/MongoTransactionRunner.js');
const TicketAssigneeSummaryService = require('../../modules/tickets/services/TicketAssigneeSummaryService.js');
const TicketAssignmentRealtimePublisher = require('../../modules/tickets/services/TicketAssignmentRealtimePublisher.js');
const TicketAssignmentService = require('../../modules/tickets/services/TicketAssignmentService.js');
const TicketAuthorizationService = require('../../modules/tickets/services/TicketAuthorizationService.js');
const TicketCapabilityService = require('../../modules/tickets/services/TicketCapabilityService.js');
const TicketRealtimeAudienceResolver = require('../../modules/tickets/services/TicketRealtimeAudienceResolver.js');
const TicketRealtimePublisher = require('../../modules/tickets/services/TicketRealtimePublisher.js');
const TicketService = require('../../modules/tickets/services/TicketService.js');
const CustomerNotificationService = require('../../modules/customerNotifications/CustomerNotificationService.js');

const TicketTransferController = require('../../api/controllers/tickets/TicketTransferController.js');
const TicketTransferRepository = require('../../modules/tickets/transfers/repositories/TicketTransferRepository.js');
const TicketTransferTargetRepository = require('../../modules/tickets/transfers/repositories/TicketTransferTargetRepository.js');
const TicketTransferAuthorizationService = require('../../modules/tickets/transfers/services/TicketTransferAuthorizationService.js');
const TicketTransferQueryService = require('../../modules/tickets/transfers/services/TicketTransferQueryService.js');
const TicketTransferRealtimePublisher = require('../../modules/tickets/transfers/services/TicketTransferRealtimePublisher.js');
const TicketTransferService = require('../../modules/tickets/transfers/services/TicketTransferService.js');
const TicketTransferTargetService = require('../../modules/tickets/transfers/services/TicketTransferTargetService.js');

const TicketMessageController = require('../../api/controllers/tickets/TicketMessageController.js');
const TicketMessageRepository = require('../../modules/tickets/messages/repositories/TicketMessageRepository.js');
const TicketMessageAuthorizationService = require('../../modules/tickets/messages/services/TicketMessageAuthorizationService.js');
const TicketMessageCapabilityService = require('../../modules/tickets/messages/services/TicketMessageCapabilityService.js');
const TicketMessageQueryService = require('../../modules/tickets/messages/services/TicketMessageQueryService.js');
const TicketMessageRealtimePublisher = require('../../modules/tickets/messages/services/TicketMessageRealtimePublisher.js');
const TicketMessageService = require('../../modules/tickets/messages/services/TicketMessageService.js');

const TicketBoardController = require('../../api/controllers/tickets/TicketBoardController.js');
const TicketBoardCategoryRepository = require('../../modules/tickets/boards/repositories/TicketBoardCategoryRepository.js');
const TicketBoardItemStateRepository = require('../../modules/tickets/boards/repositories/TicketBoardItemStateRepository.js');
const TicketBoardQueryRepository = require('../../modules/tickets/boards/repositories/TicketBoardQueryRepository.js');
const TicketBoardAuthorizationService = require('../../modules/tickets/boards/services/TicketBoardAuthorizationService.js');
const TicketBoardCapabilityService = require('../../modules/tickets/boards/services/TicketBoardCapabilityService.js');
const TicketBoardCategoryService = require('../../modules/tickets/boards/services/TicketBoardCategoryService.js');
const TicketBoardEligibilityService = require('../../modules/tickets/boards/services/TicketBoardEligibilityService.js');
const TicketBoardItemStateService = require('../../modules/tickets/boards/services/TicketBoardItemStateService.js');
const TicketBoardQueryService = require('../../modules/tickets/boards/services/TicketBoardQueryService.js');
const TicketBoardRealtimePublisher = require('../../modules/tickets/boards/services/TicketBoardRealtimePublisher.js');

const SettingsService = require('../../modules/settings/services/SettingsService.js');
const UserManagementService = require('../../modules/users/services/UserManagementService.js');
const AnalyticsService = require('../../modules/analytics/AnalyticsService.js');
const SlaService = require('../../modules/sla/SlaService.js');

const createServiceContainer = ({ config, logger } = {}) => {
    const organization = createOrganizationServices();
    const userRepository = new UserRepository(config?.userProfileEmailDomain);
    const membershipRepository = new OrganizationMembershipRepository();
    const accessRequestRepository = new AccessRequestRepository();

    const hierarchyIntegrityService = new HierarchyIntegrityService({
        hierarchyRepository: organization.hierarchyAdapter
    });
    const scopeResolver = new ScopeResolver({
        userRepository,
        membershipRepository,
        hierarchyIntegrityService
    });
    const authorizationService = new AuthorizationService({ scopeResolver });

    const organizationHierarchyAuthorizationService =
        new OrganizationHierarchyAuthorizationService({
            scopeResolver,
            integrityService: organization.integrityService
        });
    const organizationRealtimePublisher = new OrganizationRealtimePublisher({
        logger
    });
    const organizationHierarchyMutationService =
        new OrganizationHierarchyMutationService({
            managementService: organization.managementService,
            authorizationService: organizationHierarchyAuthorizationService,
            transactionRunner: new MongoTransactionRunner(),
            organizationSettingModel: OrganizationSetting,
            realtimePublisher: organizationRealtimePublisher
        });
    organization.authorizationService =
        organizationHierarchyAuthorizationService;
    organization.mutationService =
        organizationHierarchyMutationService;

    const approvalPolicy = new AccessRequestApprovalPolicy({
        scopeResolver,
        hierarchyIntegrityService
    });

    let auth = null;
    let realtimePublisher = null;
    if (config?.auth) {
        const personalNumberService = new PersonalNumberService({
            signingKey: config.auth.identitySigningKey,
            pattern: config.auth.personalNumberPattern
        });
        const hasSignedIdentity = config.auth.mode === 'access_token'
            || (config.auth.mode === 'sharepoint' && config.auth.sharePointIdentitySource === 'gateway');
        const accessTokenVerifier = hasSignedIdentity ? new AccessTokenVerifier({
            authConfig: config.auth
        }) : null;
        const claimsMapper = accessTokenVerifier ? new IdentityClaimsMapper({
            authConfig: config.auth,
            personalNumberService
        }) : null;
        const authenticatedIdentityService =
            new AuthenticatedIdentityService({
                userRepository,
                accessRequestRepository,
                scopeResolver,
                personalNumberService,
                sharePointCompatibility: config.auth.sharePointCompatibility
            });
        const sharePointSessionService = config.auth.sharePointProof
            ? require('../../shared/auth/SharePointSessionService.js')({
                config: config.auth.sharePointProof,
                signingKey: config.auth.identitySigningKey,
                proofService: require('../../shared/auth/SharePointProofService.js')({
                    config: config.auth.sharePointProof, personalNumberService, tokenMaxLength: config.auth.tokenMaxLength
                }),
                authenticatedIdentityService
            }) : null;
        const accessRequestOptionsService =
            new AccessRequestOptionsService({ organization });
        const requestThrottle = new IdentityRequestThrottle();
        realtimePublisher = new AccessFlowRealtimePublisher({
            personalNumberService
        });
        const windowsIdentityService = config.auth.windows
            ? new (require('../../shared/auth/WindowsIdentityService.js').WindowsIdentityService)({
                config: config.auth.windows, personalNumberService, logger
            }) : null;
        auth = {
            personalNumberService,
            windowsIdentityService,
            windowsSessionService: windowsIdentityService && require('../../shared/auth/WindowsSessionService.js')({
                config: config.auth.windows, signingKey: config.auth.identitySigningKey, identityService: windowsIdentityService
            }),
            personalNumberSessionService: config.auth.personalNumberSession
                ? require('../../shared/auth/PersonalNumberSessionService.js').createPersonalNumberSessionService({
                    config: config.auth, userRepository, authenticatedIdentityService, personalNumberService
                }) : null,
            personalNumberIdentityService: config.auth.mode === 'personal_number'
                ? new (require('../../shared/auth/PersonalNumberIdentityService.js'))({ personalNumberService }) : null,
            accessTokenVerifier,
            claimsMapper,
            sharePointSessionService,
            authenticatedIdentityService,
            accessRequestOptionsService,
            requestThrottle,
            logger
        };
    }

    const accessRequestService = new AccessRequestService({
        authenticationMode: config?.auth?.mode,
        centralAudit: appendCentralAudit,
        userRepository,
        membershipRepository,
        accessRequestRepository,
        hierarchyIntegrityService,
        approvalPolicy,
        scopeResolver,
        realtimePublisher
    });
    const membershipService = new MembershipService({
        centralAudit: appendCentralAudit,
        userRepository,
        membershipRepository,
        hierarchyIntegrityService,
        authorizationService
    });
    const protectedRoleAssignmentService =
        new ProtectedRoleAssignmentService({
            centralAudit: appendCentralAudit,
            userRepository,
            membershipRepository,
            scopeResolver,
            hierarchyIntegrityService
        });

    const settingsService = new SettingsService({
        organization,
        scopeResolver,
        realtimePublisher: organizationRealtimePublisher
    });

    const userManagementService = auth
        ? new UserManagementService({
            centralAudit: appendCentralAudit,
            organizationIntegrityService: organization.integrityService,
            hierarchyIntegrityService,
            userRepository,
            membershipRepository,
            scopeResolver,
            membershipService,
            protectedRoleAssignmentService,
            personalNumberService: auth.personalNumberService,
            realtimePublisher
        })
        : null;
    const ticketHistoryRepository = new TicketHistoryRepository();
    const analyticsService = userManagementService
        ? new AnalyticsService({
            historyRepository: ticketHistoryRepository,
            organization,
            scopeResolver,
            userManagementService
        })
        : null;

    const ticketRepository = new TicketRepository();
    const ticketSequenceRepository = new TicketSequenceRepository();
    const ticketNumberReservationRepository = new TicketNumberReservationRepository();
    const ticketAssignmentRepository =
        new TicketAssignmentRepository();
    const ticketTransferRepository = new TicketTransferRepository();
    const ticketTransferTargetRepository =
        new TicketTransferTargetRepository();
    const ticketMessageRepository = new TicketMessageRepository();
    const boardCategoryRepository = new TicketBoardCategoryRepository();
    const boardStateRepository = new TicketBoardItemStateRepository();
    const boardQueryRepository = new TicketBoardQueryRepository();

    const ticketAuthorizationService =
        new TicketAuthorizationService({ scopeResolver });
    const ticketCapabilityService = new TicketCapabilityService({
        authorizationService: ticketAuthorizationService
    });

    const ticketAudienceResolver = new TicketRealtimeAudienceResolver({
        roomRepository: organization.roomRepository
    });
    const ticketRealtimePublisher = new TicketRealtimePublisher({ logger, audienceResolver: ticketAudienceResolver });
    const assignmentRealtimePublisher =
        new TicketAssignmentRealtimePublisher({ logger });
    if (userManagementService) Object.assign(userManagementService, {
        assignmentRealtimePublisher, ticketRealtimePublisher
    });
    const transferRealtimePublisher =
        new TicketTransferRealtimePublisher({ logger, audienceResolver: ticketAudienceResolver });
    const messageRealtimePublisher =
        new TicketMessageRealtimePublisher({ organization, logger });
    const boardRealtimePublisher =
        new TicketBoardRealtimePublisher({ logger });

    const transferAuthorizationService =
        new TicketTransferAuthorizationService({
            ticketAuthorizationService
        });
    const messageAuthorizationService =
        new TicketMessageAuthorizationService({
            ticketAuthorizationService
        });
    const messageCapabilityService =
        new TicketMessageCapabilityService();
    const assigneeSummaryService = new TicketAssigneeSummaryService({
        userRepository
    });
    const transactionRunner = new MongoTransactionRunner();

    const slaService = new SlaService({ settingsService, transactionRunner, ticketRepository,
        ticketAuthorizationService, realtimePublisher: organizationRealtimePublisher, logger });
    settingsService.slaService = slaService;

    const customerNotifications = new CustomerNotificationService({ config: config?.customerEmail, logger });
    const ticketService = new TicketService({
        customerNotifications,
        lifecycleLock: lockUserLifecycle,
        validateFieldValues: require('../../modules/tickets/domain/typedFieldValidation.js').validateRoomTypedValues,
        slaService,
        settingsService,
        organization,
        ticketRepository,
        historyRepository: ticketHistoryRepository,
        sequenceRepository: ticketSequenceRepository,
        reservationRepository: ticketNumberReservationRepository,
        authorizationService: ticketAuthorizationService,
        capabilityService: ticketCapabilityService,
        transactionRunner,
        realtimePublisher: ticketRealtimePublisher,
        assigneeSummaryService,
        transferRepository: ticketTransferRepository
    });

    const ticketAssignmentService = new TicketAssignmentService({
        lifecycleLock: lockUserLifecycle,
        organization,
        userRepository,
        membershipRepository,
        ticketRepository,
        assignmentRepository: ticketAssignmentRepository,
        historyRepository: ticketHistoryRepository,
        authorizationService: ticketAuthorizationService,
        capabilityService: ticketCapabilityService,
        transactionRunner,
        assigneeSummaryService,
        assignmentRealtimePublisher,
        ticketRealtimePublisher
    });

    ticketService.ticketAssignmentService=ticketAssignmentService;
    ticketService.creationAssignmentService=new (require('../../modules/tickets/services/CreationAssignmentService.js'))({organization,authorizationService:ticketAuthorizationService,logger});

    const ticketTransferService = new TicketTransferService({
        organization,
        settingsService,
        ticketRepository,
        assignmentRepository: ticketAssignmentRepository,
        historyRepository: ticketHistoryRepository,
        transferRepository: ticketTransferRepository,
        authorizationService: ticketAuthorizationService,
        capabilityService: ticketCapabilityService,
        transferAuthorizationService,
        transactionRunner,
        assigneeSummaryService,
        realtimePublisher: transferRealtimePublisher
    });
    ticketService.transferService = ticketTransferService;
    const ticketTransferQueryService = new TicketTransferQueryService({
        historyRepository: ticketHistoryRepository,
        organization,
        ticketRepository,
        transferRepository: ticketTransferRepository,
        authorizationService: ticketAuthorizationService,
        transferAuthorizationService,
        capabilityService: ticketCapabilityService,
        userSummaryService: assigneeSummaryService
    });
    const ticketTransferTargetService = new TicketTransferTargetService({
        ticketRepository,
        transferService: ticketTransferService,
        targetRepository: ticketTransferTargetRepository,
        authorizationService: ticketAuthorizationService
    });

    const ticketMessageService = new TicketMessageService({
        ticketRepository,
        messageRepository: ticketMessageRepository,
        authorizationService: messageAuthorizationService,
        capabilityService: messageCapabilityService,
        userSummaryService: assigneeSummaryService,
        realtimePublisher: messageRealtimePublisher
    });
    const ticketMessageQueryService = new TicketMessageQueryService({
        ticketRepository,
        messageRepository: ticketMessageRepository,
        authorizationService: messageAuthorizationService,
        capabilityService: messageCapabilityService,
        userSummaryService: assigneeSummaryService
    });

    const boardAuthorizationService =
        new TicketBoardAuthorizationService({
            organization,
            scopeResolver
        });
    const boardCapabilityService = new TicketBoardCapabilityService();
    const boardEligibilityService = new TicketBoardEligibilityService({
        ticketRepository,
        transferRepository: ticketTransferRepository
    });
    const boardCategoryService = new TicketBoardCategoryService({
        authorizationService: boardAuthorizationService,
        categoryRepository: boardCategoryRepository,
        realtimePublisher: boardRealtimePublisher
    });
    const boardItemStateService = new TicketBoardItemStateService({
        authorizationService: boardAuthorizationService,
        eligibilityService: boardEligibilityService,
        capabilityService: boardCapabilityService,
        categoryRepository: boardCategoryRepository,
        stateRepository: boardStateRepository,
        realtimePublisher: boardRealtimePublisher
    });
    const boardQueryService = new TicketBoardQueryService({
        authorizationService: boardAuthorizationService,
        capabilityService: boardCapabilityService,
        ticketCapabilityService,
        categoryRepository: boardCategoryRepository,
        queryRepository: boardQueryRepository,
        historyRepository: ticketHistoryRepository
    });

    const ticketController = new TicketController({ ticketService });
    const assignmentController = new TicketAssignmentController({
        assignmentService: ticketAssignmentService
    });
    const transferController = new TicketTransferController({
        transferService: ticketTransferService,
        queryService: ticketTransferQueryService,
        targetService: ticketTransferTargetService
    });
    const messageController = new TicketMessageController({
        messageService: ticketMessageService,
        queryService: ticketMessageQueryService
    });
    const boardController = new TicketBoardController({
        categoryService: boardCategoryService,
        itemStateService: boardItemStateService,
        queryService: boardQueryService
    });

    const itziService = new (require('../../modules/itzi/ItziService.js'))({
        config: config?.itzi, organization, scopeResolver, ticketService, transactionRunner,
        realtimePublisher: organizationRealtimePublisher
    });
    const operationsAccess = new (require('../../modules/itzi/operations/OperationsAccessService.js'))({ itziService });
    const operationsRealtime = new (require('../../modules/itzi/operations/OperationsRealtimePublisher.js'))({ access: operationsAccess });
    const itziOperations = {
        access: operationsAccess,
        inquiries: new (require('../../modules/itzi/operations/OperationsInquiryService.js'))({ access: operationsAccess }),
        activity: new (require('../../modules/itzi/operations/OperationsActivityService.js'))({ access: operationsAccess, config: itziService.config, logger,
            onChanged: resource => operationsRealtime.changed('itzi:activity-changed', resource) }),
        reports: new (require('../../modules/itzi/OperationsReportService.js'))({ accessService: operationsAccess, maxBytes: config?.itzi?.reports?.maxOriginalBytes }),
        realtimePublisher: operationsRealtime
    };
    return {
        itziService,
        learningService: new (require('../../modules/learning/LearningService.js'))({
            scopeResolver, organization, ticketAuthorizationService, settingsService, itziService
        }),
        itziOperations,
        organization,
        userRepository,
        membershipRepository,
        accessRequestRepository,
        hierarchyIntegrityService,
        scopeResolver,
        authorizationService,
        approvalPolicy,
        accessRequestService,
        membershipService,
        protectedRoleAssignmentService,
        settingsService,
        slaService,
        userManagementService,
        analyticsService,
        liveDashboardMode: config?.liveDashboardMode || 'OPEN_ONLY',
        realtimePublisher,
        organizationRealtimePublisher,
        auth,
        tickets: {
            customerNotifications,
            ticketRepository,
            ticketHistoryRepository,
            ticketSequenceRepository,
            ticketAssignmentRepository,
            ticketTransferRepository,
            ticketTransferTargetRepository,
            ticketMessageRepository,
            boardCategoryRepository,
            boardStateRepository,
            boardQueryRepository,
            authorizationService: ticketAuthorizationService,
            capabilityService: ticketCapabilityService,
            transferAuthorizationService,
            messageAuthorizationService,
            messageCapabilityService,
            realtimePublisher: ticketRealtimePublisher,
            assignmentRealtimePublisher,
            transferRealtimePublisher,
            messageRealtimePublisher,
            boardRealtimePublisher,
            assigneeSummaryService,
            ticketService,
            assignmentService: ticketAssignmentService,
            transferService: ticketTransferService,
            transferQueryService: ticketTransferQueryService,
            transferTargetService: ticketTransferTargetService,
            messageService: ticketMessageService,
            messageQueryService: ticketMessageQueryService,
            boardAuthorizationService,
            boardCapabilityService,
            boardEligibilityService,
            boardCategoryService,
            boardItemStateService,
            boardQueryService,
            controller: ticketController,
            assignmentController,
            transferController,
            messageController,
            boardController
        }
    };
};

module.exports = createServiceContainer;
