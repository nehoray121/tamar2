import React, { useEffect, useRef } from 'react';
import Icon from '../../../components/common/TamarIcon.jsx';
import DashboardInquiryListItem from './DashboardInquiryListItem.jsx';

const DashboardInquiryModal = ({
    modalConfig,
    searchValue,
    onSearchChange,
    onClose,
    onSelectItem,
    onPageChange,
    onRetry
}) => {
    const dialog = useRef(null);
    const closeRef = useRef(onClose); closeRef.current = onClose;
    useEffect(() => {
        if (!modalConfig.isOpen) return;
        const previous = document.activeElement;
        dialog.current?.querySelector('button, input')?.focus();
        const keydown = event => {
            if (event.key === 'Escape') closeRef.current();
            if (event.key !== 'Tab') return;
            const controls = [...dialog.current.querySelectorAll('button:not(:disabled), input')];
            const first = controls[0], last = controls.at(-1);
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        };
        window.addEventListener('keydown', keydown);
        return () => { window.removeEventListener('keydown', keydown); if (previous?.isConnected) previous.focus(); };
    }, [modalConfig.isOpen]);
    if (!modalConfig.isOpen) return null;

    const itemLabel = modalConfig.itemLabel || 'פניות';
    const resultsReady = !modalConfig.loading && !modalConfig.error;
    const query = searchValue.trim().toLowerCase();
    const visibleItems = query && !modalConfig.remote
        ? modalConfig.filteredData.filter((item) => {
            const haystack = [
                item.id,
                item.ticketNumber,
                item.displayId,
                item.taskNumber,
                item.requester,
                item.phone,
                item.assignee,
                item.assigneeLabel,
                item.priority,
                item.subject,
                item.description
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();

            return haystack.includes(query);
        })
        : modalConfig.filteredData;

    return (
        <div className="dashboard-modal-layer-v4b" dir="rtl">
            <button
                type="button"
                className="dashboard-modal-scrim-v4b"
                aria-label="סגור חלון פניות"
                onClick={onClose}
            />

            <section
                ref={dialog}
                className="dashboard-modal-v4b dashboard-modal-v4b--inquiries"
                role="dialog"
                aria-modal="true"
                aria-labelledby="dashboard-inquiry-modal-title"
            >
                <header className="dashboard-modal-v4b__header">
                    <div>
                        <h2
                            id="dashboard-inquiry-modal-title"
                            className="dashboard-modal-v4b__title"
                        >
                            {modalConfig.title}
                        </h2>
                        <p className="dashboard-modal-v4b__subtitle">
                            {modalConfig.subtitle}
                        </p>
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="סגור"
                        className="tamar-ui-icon-btn tamar-ui-icon-btn--sm"
                    >
                        <Icon name="close" className="h-3.5 w-3.5" />
                    </button>
                </header>

                <div className="dashboard-modal-toolbar-v4b">
                    <label className="dashboard-modal-search-v4b">
                        <Icon
                            name="search"
                            className="h-3.5 w-3.5"
                        />
                        <input
                            value={searchValue}
                            onChange={(event) =>
                                onSearchChange(event.target.value)
                            }
                            placeholder={modalConfig.remote ? 'חיפוש לפי מספר פנייה, נושא או תיאור...' : 'חיפוש לפי מספר פנייה, שם או נושא...'}
                            aria-label="חיפוש בפניות המדד"
                        />
                    </label>

                    {resultsReady && <span className="dashboard-count-chip-v4b dashboard-count-chip-v4b--neutral">
                        <strong>{modalConfig.remote ? modalConfig.totalItems : visibleItems.length}</strong>
                        <span>{itemLabel} בסך הכול</span>
                    </span>}
                </div>

                <div className="dashboard-modal-v4b__body dashboard-modal-v4b__body--list">
                    {modalConfig.loading ? <p role="status">טוען פניות...</p> : modalConfig.error ? <div role="alert"><p>{modalConfig.error}</p><button type="button" onClick={onRetry}>נסה שוב</button></div> : visibleItems.length ? (
                        <div className="dashboard-modal-inquiry-list-v4b">
                            {visibleItems.map((item) => (
                                <DashboardInquiryListItem
                                    key={item.id || item.ticketNumber}
                                    item={item}
                                    onSelect={onSelectItem}
                                    actionLabel={modalConfig.itemActionLabel}
                                />
                            ))}
                        </div>
                    ) : (
                        <div className="dashboard-empty-v4b">
                            <span className="dashboard-empty-v4b__icon">
                                <Icon name="search" className="h-4 w-4" />
                            </span>
                            <strong>לא נמצאו {itemLabel}</strong>
                            <span>{query ? 'נסו לשנות את מילת החיפוש.' : 'אין פניות המתאימות למדד ולמסננים שנבחרו.'}</span>
                        </div>
                    )}
                </div>

                <footer className="dashboard-modal-v4b__footer">
                    <span className="dashboard-modal-v4b__meta">
                        {resultsReady && <>{modalConfig.remote ? modalConfig.totalItems : visibleItems.length} תוצאות</>}
                    </span>

                    <div className="dashboard-modal-v4b__footer-actions">
                        {resultsReady && modalConfig.remote && modalConfig.totalPages > 1 && <>
                            <button type="button" className="tamar-ui-btn tamar-ui-btn--secondary" disabled={modalConfig.loading || modalConfig.page <= 1} onClick={() => onPageChange(modalConfig.page - 1)}>הקודם</button>
                            <span>עמוד {modalConfig.page} מתוך {modalConfig.totalPages}</span>
                            <button type="button" className="tamar-ui-btn tamar-ui-btn--secondary" disabled={modalConfig.loading || modalConfig.page >= modalConfig.totalPages} onClick={() => onPageChange(modalConfig.page + 1)}>הבא</button>
                        </>}
                        <button
                            type="button"
                            onClick={onClose}
                            className="tamar-ui-btn tamar-ui-btn--secondary"
                        >
                            סגירה
                        </button>
                    </div>
                </footer>
            </section>
        </div>
    );
};

export default DashboardInquiryModal;
