export const buildHierarchyBreadcrumb = ({
    selectedEnvironment,
    selectedSubEnvironment,
    selectedRoom,
    subEnvironments = []
}) => {
    // Resolve the real parent even when selecting a room in the all-rooms view.
    // Never borrow a previous directory selection from another branch.
    const room = selectedRoom?.environmentId === selectedEnvironment?.id ? selectedRoom : null;
    const candidates = [selectedSubEnvironment, ...subEnvironments].filter(Boolean);
    const subEnvironment = room
        ? candidates.find(item => item.id === room.subEnvironmentId && item.environmentId === selectedEnvironment?.id)
        : selectedSubEnvironment?.environmentId === selectedEnvironment?.id ? selectedSubEnvironment : null;
    const selectedPath = [
        selectedEnvironment
            ? { key: selectedEnvironment.id, level: 'environment', name: selectedEnvironment.name, entity: selectedEnvironment }
            : null,
        subEnvironment
            ? { key: subEnvironment.id, level: 'subEnvironment', name: subEnvironment.name, entity: subEnvironment }
            : null,
        room
            ? { key: room.id, level: 'room', name: room.name, entity: room }
            : null
    ].filter(Boolean);

    return selectedPath.length
        ? selectedPath
        : [{ key: 'root', level: 'root', name: 'כל הסביבות', entity: null }];
};
