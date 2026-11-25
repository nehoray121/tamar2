export const buildEnvironmentOptions = (catalog) => (catalog?.environments || []).map((environment) => ({
    ...environment,
    subEnvironments: catalog.subEnvironments
        .filter(sub => sub.environmentId === environment.id)
        .map(sub => ({
            ...sub,
            rooms: catalog.rooms.filter(room => room.subEnvironmentId === sub.id && room.environmentId === environment.id)
        }))
}));

export function transferDestinationOptions(targets) {
    const environments = new Map();
    const subEnvironments = new Map();
    const rooms = targets.map(({ environment, subEnvironment, ...room }) => {
        environments.set(environment.id, environment);
        subEnvironments.set(subEnvironment.id, { ...subEnvironment, environmentId: environment.id });
        return { ...room, environmentId: environment.id, subEnvironmentId: subEnvironment.id };
    });
    return buildEnvironmentOptions({ environments: [...environments.values()], subEnvironments: [...subEnvironments.values()], rooms });
}
