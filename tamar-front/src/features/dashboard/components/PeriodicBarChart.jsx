import React, { useEffect, useRef, useState } from 'react';
import { createEmptyPeriodSeries, getBarChartScale } from '../utils/dashboardPeriodChart.js';
import './dashboardSlaChart.css';
import Icon from '../../../components/common/TamarIcon.jsx';

const PeriodicBarChart = ({
    data = [],
    filters = {},
    referenceDate = new Date(),
    onBarClick,
    barsPerPage = 6,
    isExpanded = false,
    resetKey = ''
}) => {
    const [page, setPage] = useState(0);
    const chartRef = useRef(null);
    const [availableWidth, setAvailableWidth] = useState(null);
    const chartData = data.length ? data : createEmptyPeriodSeries(filters, referenceDate);
    const requestedPageSize = Math.max(1, Math.floor(Number(barsPerPage)) || 6);
    // Keep labels readable on narrow cards; the existing pager exposes every bucket.
    const pageSize = availableWidth === null ? requestedPageSize : Math.min(
        requestedPageSize, Math.max(1, Math.floor((availableWidth - 52) / 72))
    );
    const pageCount = Math.max(1, Math.ceil(chartData.length / pageSize));
    const currentPage = Math.min(page, pageCount - 1);
    const { maxVal, isEmpty, yAxisMax, yAxisSteps } = getBarChartScale(data);
    const visibleBars = chartData.slice(
        currentPage * pageSize,
        currentPage * pageSize + pageSize
    );
    useEffect(() => {
        const chart = chartRef.current;
        const observer = new ResizeObserver(([entry]) => setAvailableWidth(entry.contentRect.width));
        observer.observe(chart);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        setPage((currentPage) => Math.min(currentPage, pageCount - 1));
    }, [pageCount, pageSize, chartData.length]);

    useEffect(() => {
        setPage(0);
    }, [resetKey]);

    return (
        <div
            ref={chartRef}
            className="dashboard-chart-v4a"
            style={{ '--period-axis-width': `max(24px, ${String(yAxisMax).length}ch)` }}
            data-expanded={isExpanded ? 'true' : 'false'}
            data-chart-empty={isEmpty ? 'true' : 'false'}
            aria-label={isEmpty ? 'גרף פניות ריק, סולם אפס עד עשר' : 'גרף פניות לפי התקופה שנבחרה'}
        >
            <div className="dashboard-chart-v4a__plot" dir="ltr">
                <div className="dashboard-chart-v4a__axis">
                    {yAxisSteps.map((step, index) => (
                        <span
                            key={step}
                            className="dashboard-chart-v4a__axis-tick"
                            style={{
                                top: `${(1 - step) * 100}%`,
                                transform:
                                    index === 0
                                        ? 'translateY(0)'
                                        : index === yAxisSteps.length - 1
                                          ? 'translateY(-100%)'
                                          : 'translateY(-50%)'
                            }}
                        >
                            {Math.round(yAxisMax * step)}
                        </span>
                    ))}
                </div>

                <div className="dashboard-chart-v4a__plot-area">
                    {yAxisSteps.map((step, index) => (
                        <div
                            key={step}
                            className={
                                index === yAxisSteps.length - 1
                                    ? 'dashboard-chart-v4a__grid-line dashboard-chart-v4a__grid-line--base'
                                    : 'dashboard-chart-v4a__grid-line'
                            }
                            style={{ top: `${(1 - step) * 100}%` }}
                        />
                    ))}

                    <div className="dashboard-chart-v4a__bars">
                        {visibleBars.map((item, index) => {
                            if (!item || !(Number(item.total) > 0)) {
                                return (
                                    <div
                                        key={`empty-${index}`}
                                        className="dashboard-chart-v4a__bar-slot"
                                    />
                                );
                            }

                            const normalizedValue = Math.max(
                                0,
                                Math.min(item.total, yAxisMax)
                            );
                            const heightPct =
                                (normalizedValue / yAxisMax) * 100;
                            const isPeak = item.total === maxVal && maxVal > 0;

                            return (
                                <button
                                    key={`${item.label}-${index}`}
                                    type="button"
                                    className="dashboard-chart-v4a__bar-slot"
                                    title={`${item.label} - ${item.total} פניות`}
                                    aria-label={`${item.label}: ${item.total} פניות`}
                                    onClick={() => onBarClick?.(item)}
                                >
                                    <span
                                        className="dashboard-chart-v4a__value-chip"
                                        style={{
                                            bottom: `calc(${heightPct}% + 7px)`
                                        }}
                                    >
                                        {item.total}
                                    </span>

                                    <span
                                        className="dashboard-chart-v4a__bar"
                                        data-peak={isPeak ? 'true' : 'false'}
                                        style={{ height: `${heightPct}%`, ...(item.color ? { background: item.color } : {}) }}
                                    />
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>

            <div className="dashboard-chart-v4a__labels" dir="ltr">
                <div />
                <div className="dashboard-chart-v4a__labels-row">
                    {visibleBars.map((item, index) => (
                        <div
                            key={
                                item
                                    ? `${item.label}-label-${index}`
                                    : `empty-label-${index}`
                            }
                            className="dashboard-chart-v4a__label-slot"
                        >
                            {item && (
                                <span
                                    title={item.label}
                                    dir="rtl"
                                    className="dashboard-chart-v4a__label"
                                    data-peak={
                                        item.total === maxVal && maxVal > 0
                                            ? 'true'
                                            : 'false'
                                    }
                                >
                                    {item.label}
                                </span>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            {pageCount > 1 && (





                <div className="dashboard-chart-v4a__pager" dir="rtl">
  <button
                        type="button"
                        onClick={() =>
                            setPage((currentPage) =>
                                Math.min(pageCount - 1, currentPage + 1)
                            )
                        }
                        disabled={currentPage >= pageCount - 1}
                        className="dashboard-chart-v4a__pager-btn"
                    >
                        <Icon name="arrowRight" className="h-3.5 w-3.5" />
                        הבא
                    </button>




                    <span className="dashboard-chart-v4a__pager-summary">
                        מציג עמודות{'  '}
                        <strong>   {Math.min(chartData.length, (currentPage + 1) * pageSize)} </strong>–
                        <strong>
                             {currentPage * pageSize + 1}
                        </strong>{' '}
                        מתוך <strong>{chartData.length}</strong>
                    </span>

                  
                    <button
                        type="button"
                        onClick={() =>
                            setPage((currentPage) =>
                                Math.max(0, currentPage - 1)
                            )
                        }
                        disabled={currentPage === 0}
                        className="dashboard-chart-v4a__pager-btn"
                    >
                        הקודם
                        <Icon name="arrowLeft" className="h-3.5 w-3.5" />
                    </button>
                </div>
            )}
        </div>
    );
};

export default PeriodicBarChart;
