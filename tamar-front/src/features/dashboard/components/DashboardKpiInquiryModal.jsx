import React, { useEffect, useState } from 'react';
import { dashboardApi } from '../api/dashboardApi.js';
import DashboardInquiryModal from './DashboardInquiryModal.jsx';

export default function DashboardKpiInquiryModal({ selection, onClose, onSelectItem }) {
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [revision, setRevision] = useState(0);
    const [state, setState] = useState({ loading: true, items: [], totalItems: 0, totalPages: 0 });
    useEffect(() => {
        const controller = new AbortController();
        setState(current => ({ ...current, loading: true, error: '', items: [] }));
        const timer = setTimeout(async () => {
            try {
                const response = await dashboardApi.getKpiItems({ ...selection.scope, selection: selection.id, evaluatedAt: selection.evaluatedAt, search: search.trim(), page, limit: 25 }, { signal: controller.signal });
                if (!controller.signal.aborted) setState({ ...response.data, loading: false, error: '' });
            } catch (error) {
                if (!controller.signal.aborted) setState(current => ({ ...current, loading: false,
                    error: error.authorization ? error.message : 'לא ניתן לטעון את פניות המדד. נסו שוב.' }));
            }
        }, search ? 250 : 0);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [selection, search, page, revision]);
    return <DashboardInquiryModal modalConfig={{ isOpen: true, title: selection.title,
        subtitle: selection.id === 'averageTime' ? 'הפניות שתרמו לחישוב זמן הטיפול הממוצע' : selection.subtitle,
        filteredData: state.items, itemActionLabel: 'פתח פרטי פנייה', remote: true, ...state, page }} searchValue={search}
        onSearchChange={value => { setPage(1); setSearch(value); }} onPageChange={setPage}
        onRetry={() => setRevision(value => value + 1)} onClose={onClose} onSelectItem={onSelectItem} />;
}
