import {
    authenticatedHttpClient
} from '../../tickets/boards/api/authenticatedHttpClient.js';

const encode = (value) => encodeURIComponent(String(value));

export const createOrganizationHierarchyApi = (
    request = authenticatedHttpClient
) => ({
    getEnvironmentOu({ environmentId, signal }) {
        return request(`/api/environments/${encode(environmentId)}/ou`, { signal, notifyOnError: false });
    },
    updateEnvironmentOu({ environmentId, ou, version, signal }) {
        return request(`/api/environments/${encode(environmentId)}/ou`, {
            method: 'PUT', body: { ou }, headers: { 'If-Match': `"${version}"` }, signal, notifyOnError: false
        });
    },
    getEmailSettings({ environmentId, signal }) {
        return request(`/api/environments/${encode(environmentId)}/email-settings`, { signal });
    },
    updateEmailSettings({ environmentId, defaultEmailDomain, fromAddress, replyTo, version, signal }) {
        return request(`/api/environments/${encode(environmentId)}/email-settings`, {
            method: 'PUT',
            body: { defaultEmailDomain, ...(fromAddress !== undefined ? { fromAddress } : {}), ...(replyTo !== undefined ? { replyTo } : {}) },
            headers: { 'If-Match': String(version) }, signal
        });
    },
    createEnvironment({ systemId, input, signal }) {
        return request(
            `/api/systems/${encode(systemId)}/environments`,
            {
                method: 'POST',
                body: input,
                signal
            }
        );
    },

    createSubEnvironment({ environmentId, input, signal }) {
        return request(
            `/api/environments/${encode(environmentId)}/sub-environments`,
            {
                method: 'POST',
                body: input,
                signal
            }
        );
    },

    listFieldCopySources({subEnvironmentId, signal}) {
        return request(`/api/sub-environments/${encode(subEnvironmentId)}/field-copy-sources`, {signal});
    },
    createRoom({ subEnvironmentId, input, signal }) {
        return request(
            `/api/sub-environments/${encode(subEnvironmentId)}/rooms`,
            {
                method: 'POST',
                body: input,
                signal
            }
        );
    }
});

export const organizationHierarchyApi = createOrganizationHierarchyApi();
