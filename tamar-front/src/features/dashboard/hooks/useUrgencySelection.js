import { useEffect, useMemo, useState } from 'react';
import { DONUT_CATEGORIES_PER_PAGE, DONUT_INQUIRIES_PER_PAGE } from '../constants/dashboard.constants.js';

import { categoryIdentity, categoryColor, formatPercentage } from '../utils/dashboardDistribution.js';

// CRITICAL and HIGH can share a display label. Keep their canonical identity
// for selection and ticket matching; legacy label-only groups retain fallback.
export function getUrgencyCategoryId(segment) {
    return categoryIdentity(segment || {});
}

export function getUrgencyCategoryInquiries(segment, source = []) {
    if (Array.isArray(segment?.items)) return segment.items;
    return source.filter(inquiry => segment?.key
        ? inquiry.priorityKey === segment.key
        : (inquiry.priority || 'לא מסווג') === segment?.rawLabel);
}

export function useUrgencySelection({ donutSource, prioritySource = [], distributionGroups = null, expandedSection, now }) {
    const [selectedDonutCategoryId, setSelectedDonutCategoryId] = useState(null);
    const [donutCategoryPage, setDonutCategoryPage] = useState(0);
    const [donutInquiryPage, setDonutInquiryPage] = useState(0);

    const allPriorityData = useMemo(() => {
        let groups = distributionGroups ?? prioritySource;
        if (!distributionGroups && !prioritySource.length) {
            const byId = new Map();
            for (const item of donutSource) {
                const key = item.priorityKey || item.priority;
                const current = byId.get(key) || { key, label: item.priority, value: 0, color: item.chartColor, items: [] };
                current.value++; current.items.push(item); byId.set(key, current);
            }
            groups = [...byId.values()];
        }
        return groups.map(group => {
            const id = categoryIdentity(group);
            return { ...group, id, label: group.label || group.name || 'ללא ערך',
                rawLabel: group.rawLabel || group.label, value: Number(group.total ?? group.value ?? 0),
                color: categoryColor(id, group.color) };
        }).filter(item => Number.isFinite(item.value) && item.value > 0);
    }, [distributionGroups, donutSource, prioritySource]);
    // Preserve the full denominator and expose every category, including >10.
    const priorityData = allPriorityData;
    const totalDonutInquiries = allPriorityData.reduce((sum, item) => sum + item.value, 0);
    const hiddenDonutCategoryCount = 0;
    const hiddenDonutInquiryCount = 0;

    const donutCategories = useMemo(() => {
        const total = totalDonutInquiries;

        return priorityData.map((item) => {

            const inquiriesByCategory = [...getUrgencyCategoryInquiries(item, donutSource)].sort(
                (a, b) =>
                    (a.priorityLevel ?? 999)
                    - (b.priorityLevel ?? 999)
                    || String(b.date || '').localeCompare(
                        String(a.date || '')
                    )
            );
            const percentage = total > 0 ? (item.value / total) * 100 : 0;

            return {
                ...item,
                id: getUrgencyCategoryId(item),
                shortLabel: item.label.replace(/-\d+$/, ''),
                inquiries: inquiriesByCategory,
                percentage,
                percentageBasis: total > donutSource.length ? 'מהשיוכים' : 'מהפניות',
                formattedPercentage: formatPercentage(item.value, total),
                lightColor: item.color + '12',
                borderColor: item.color + '40'
            };
        });
    }, [priorityData, donutSource, totalDonutInquiries]);

    const visibleDonutCategories = expandedSection === 'donut' ? priorityData : priorityData.slice(0, 4);
    const hasHiddenDonutCategories = hiddenDonutCategoryCount > 0 || (expandedSection !== 'donut' && priorityData.length > 4);
    const totalDonutCategoryPages = Math.max(1, Math.ceil(donutCategories.length / DONUT_CATEGORIES_PER_PAGE));
    const selectedDonutCategory = donutCategories.find((category) => category.id === selectedDonutCategoryId) ?? donutCategories[0] ?? null;
    const selectedDonutInquiries = selectedDonutCategory?.inquiries ?? [];
    const totalDonutInquiryPages = Math.max(1, Math.ceil(selectedDonutInquiries.length / DONUT_INQUIRIES_PER_PAGE));
    const visibleDonutCategoryCards = donutCategories.slice(
        donutCategoryPage * DONUT_CATEGORIES_PER_PAGE,
        (donutCategoryPage + 1) * DONUT_CATEGORIES_PER_PAGE
    );
    const visibleSelectedDonutInquiries = selectedDonutInquiries.slice(
        donutInquiryPage * DONUT_INQUIRIES_PER_PAGE,
        (donutInquiryPage + 1) * DONUT_INQUIRIES_PER_PAGE
    );

    useEffect(() => {
        setDonutCategoryPage((currentPage) => Math.min(currentPage, totalDonutCategoryPages - 1));
    }, [totalDonutCategoryPages]);

    useEffect(() => {
        setDonutInquiryPage((currentPage) => Math.min(currentPage, totalDonutInquiryPages - 1));
    }, [totalDonutInquiryPages]);

    useEffect(() => {
        if (donutCategories.length === 0) {
            setSelectedDonutCategoryId(null);
            return;
        }

        if (!selectedDonutCategoryId || !donutCategories.some((category) => category.id === selectedDonutCategoryId)) {
            setSelectedDonutCategoryId(donutCategories[0].id);
        }
    }, [donutCategories, selectedDonutCategoryId]);

    const selectDonutCategory = (categoryId) => {
        const selectedIndex = donutCategories.findIndex((category) => category.id === categoryId);
        if (selectedIndex === -1) return;

        setSelectedDonutCategoryId(categoryId);
        setDonutInquiryPage(0);
        setDonutCategoryPage(Math.floor(selectedIndex / DONUT_CATEGORIES_PER_PAGE));
    };

    const formatDonutInquiryAge = (dateValue) => {
        const ageInHours = Math.max(1, Math.round((now - new Date(dateValue + 'T12:00:00')) / 3600000));
        return ageInHours < 24 ? ageInHours + ' שעות' : Math.max(1, Math.floor(ageInHours / 24)) + ' ימים';
    };

    return {
        exportGroups: allPriorityData.map(item => ({
            label: item.label,
            total: item.value,
            color: item.color,
            items: getUrgencyCategoryInquiries(item, donutSource)
        })),
        priorityData,
        donutCategories,
        visibleDonutCategories,
        hasHiddenDonutCategories,
        hiddenDonutCategoryCount,
        hiddenDonutInquiryCount,
        totalDonutCategoryCount: allPriorityData.length,
        totalDonutInquiries,
        visibleDonutCategoryCards,
        selectedDonutCategory,
        visibleSelectedDonutInquiries,
        donutCategoryPage,
        setDonutCategoryPage,
        totalDonutCategoryPages,
        donutInquiryPage,
        setDonutInquiryPage,
        totalDonutInquiryPages,
        selectDonutCategory,
        formatDonutInquiryAge
    };
}
