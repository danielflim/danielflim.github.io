import { state } from './state.js';
import { colors, DEFAULT_WIDTH, DEFAULT_HEIGHT } from './config.js?v=10';
import { getGradeWeight, getIntersection } from './utils.js?v=10';
import { syncFiltersToNode, syncFiltersToSelection, clearFilterSelection, getDomainsForGrade } from './filters.js?v=10';

function getTopBarHeight() {
    const topBars = document.getElementById('top-bars') || document.querySelector('.header-controls');
    return topBars ? topBars.getBoundingClientRect().height : 112;
}

function clearColumnHeaders() {
    if (state.g) {
        state.g.selectAll('.column-headers-layer').remove();
    }
}

function setStatusBanner(html) {
    const banner = document.getElementById('top25-banner');
    if (!banner) return;
    if (html) {
        banner.innerHTML = html;
        banner.classList.add('visible');
    } else {
        banner.classList.remove('visible');
    }
}

function setTop25Chrome(mode) {
    const supportsBtn = document.getElementById('top25-supports-btn');
    const totalBtn = document.getElementById('top25-total-btn');
    const prereqsBtn = document.getElementById('top25-prereqs-btn');
    if (supportsBtn) supportsBtn.classList.toggle('active', mode === 'supports');
    if (totalBtn) totalBtn.classList.toggle('active', mode === 'total');
    if (prereqsBtn) prereqsBtn.classList.toggle('active', mode === 'prereqs');
    if (mode === 'supports') {
        setStatusBanner(`<span class="text-amber-500 font-bold">★</span><span><strong>Top 25 Direct Support</strong> · Sized by standards directly supported · Click any card to inspect</span>`);
    } else if (mode === 'total') {
        setStatusBanner(`<span class="text-emerald-500 font-bold">✦</span><span><strong>Top 25 Total Impact</strong> · Sized by standards supported directly &amp; indirectly · Click any card to inspect</span>`);
    } else if (mode === 'prereqs') {
        setStatusBanner(`<span class="text-purple-500 font-bold">◆</span><span><strong>Top 25 Most Prerequisites</strong> · Sized by prerequisite standards required · Click any card to inspect</span>`);
    } else {
        setStatusBanner('');
    }
}

function clearTop25Mode() {
    state.top25Mode = null;
    state.top25Ids = null;
    if (state.nodeGroup) {
        state.nodeGroup.classed('top25-card', false);
        state.nodeGroup.select('.node-foreign-wrapper').style('--card-scale', null);
    }
    setTop25Chrome(null);
}

export function showTooltip(event, d) {
    const tooltip = d3.select("#tooltip");
    const supports = d.supportCount || 0;
    const total = d.totalSupportCount || 0;
    const prereqs = d.prereqCount || 0;
    tooltip.style("display", "block").html(`
        <div class="flex items-center justify-between gap-2 mb-2">
            <span class="grade-badge" style="background:${colors[d.grade] || '#000'}">${d.grade}</span>
            <span class="text-[10px] font-bold text-slate-500">Direct ${supports} · Total ${total} · Prereqs ${prereqs}</span>
        </div>
        <div class="font-black text-sm text-slate-900 mb-1">${d.id}</div>
        <div class="text-[10px] text-blue-600 font-semibold mb-1">${d.domain}</div>
        <div class="text-[11px] text-slate-500 leading-relaxed line-clamp-3">${d.description || d.domain || d.id}</div>
        <div class="mt-3 text-[9px] text-blue-600 font-bold tracking-widest border-t pt-2">CLICK TO FOCUS</div>
    `);
    if (window.MathJax) MathJax.typesetPromise([tooltip.node()]);
}

export function hideTooltip() { 
    d3.select("#tooltip").style("display", "none"); 
}

export function updateLinks() {
    const focused = state.nodes.find(n => n.isExpanded);
    state.link.each(function(d) {
        let isHidden = false;
        if (focused) {
            // Only show direct links between the focused node and its visible 1-level neighbors
            isHidden = (d.source.id !== focused.id && d.target.id !== focused.id);
        } else if (state.top25Mode && state.top25Ids) {
            // Show direct support links among the Top 25 standards
            isHidden = !(state.top25Ids.has(d.source.id) && state.top25Ids.has(d.target.id) && d.source.id !== d.target.id);
        } else if (state.selectedGrade) {
            const matchNode = (n) => n.grade === state.selectedGrade && (!state.selectedDomain || n.domain === state.selectedDomain);
            isHidden = !(matchNode(d.source) && matchNode(d.target) && d.source.id !== d.target.id);
        } else if (state.currentFilter !== 'all') {
            isHidden = (d.source.domain !== state.currentFilter || d.target.domain !== state.currentFilter);
        }

        d3.select(this).classed('hidden-link', isHidden);
        if (isHidden) return;

        const sourcePoint = getIntersection(d.source, d.target);
        const targetPoint = getIntersection(d.target, d.source);
        d3.select(this)
            .attr("x1", sourcePoint.x).attr("y1", sourcePoint.y)
            .attr("x2", targetPoint.x).attr("y2", targetPoint.y);
    });
}

export function updateStyles() {
    state.nodeGroup.attr("transform", d => `translate(${d.x},${d.y})`);
    state.rects.attr("width", d => d.displayW).attr("height", d => d.displayH)
        .attr("x", d => -d.displayW/2).attr("y", d => -d.displayH/2);
    state.foreign.attr("width", d => d.displayW).attr("height", d => d.displayH)
        .attr("x", d => -d.displayW/2).attr("y", d => -d.displayH/2);
    updateLinks();
}

let activeAnimFrame = null;
let pendingOverviewZoom = null;

function cancelPendingOverviewZoom() {
    if (pendingOverviewZoom !== null) {
        clearTimeout(pendingOverviewZoom);
        pendingOverviewZoom = null;
    }
}

export function animateLayout(duration, focusId = null, tW = DEFAULT_WIDTH, tH = DEFAULT_HEIGHT, customSizes = null) {
    if (activeAnimFrame !== null) {
        cancelAnimationFrame(activeAnimFrame);
        activeAnimFrame = null;
    }
    const startTime = performance.now();
    const startStates = new Map(state.nodes.map(n => [n.id, { 
        x: n.x, y: n.y, 
        w: n.displayW || DEFAULT_WIDTH, 
        h: n.displayH || DEFAULT_HEIGHT 
    }]));

    function frame(currentTime) {
        const elapsed = currentTime - startTime;
        const progress = Math.min(1, elapsed / duration);
        const ease = d3.easeCubicInOut(progress);

        state.nodes.forEach(n => {
            const start = startStates.get(n.id);
            if (!start) return;
            n.x = start.x + (n.tx - start.x) * ease;
            n.y = start.y + (n.ty - start.y) * ease;
            
            if (customSizes && customSizes.has(n.id)) {
                const targetSize = customSizes.get(n.id);
                n.displayW = start.w + (targetSize.w - start.w) * ease;
                n.displayH = start.h + (targetSize.h - start.h) * ease;
            } else if (focusId && n.id === focusId) {
                n.displayW = start.w + (tW - start.w) * ease;
                n.displayH = start.h + (tH - start.h) * ease;
            } else {
                n.displayW = start.w + (DEFAULT_WIDTH - start.w) * ease;
                n.displayH = start.h + (DEFAULT_HEIGHT - start.h) * ease;
            }
            n.fx = n.x; n.fy = n.y;
        });

        updateStyles();

        if (progress < 1) {
            activeAnimFrame = requestAnimationFrame(frame);
        } else {
            activeAnimFrame = null;
            if (window.MathJax && window.MathJax.typesetPromise) {
                if (focusId) {
                    const expandedGroup = state.nodeGroup.filter(d => d.id === focusId);
                    const expandedNode = expandedGroup.node();
                    if (expandedNode) {
                        MathJax.typesetPromise([expandedNode]).then(() => {
                            const wrapperNode = expandedGroup.select('.node-foreign-wrapper').node();
                            if (wrapperNode) {
                                const fullHeight = Math.ceil(wrapperNode.scrollHeight);
                                const node = state.nodes.find(n => n.id === focusId);
                                if (node && fullHeight + 30 > node.displayH) {
                                    adjustExpandedCardHeight(focusId, fullHeight + 40);
                                }
                            }
                        }).catch(err => {
                            console.warn("MathJax typeset error:", err);
                        });
                    }
                }
            }
        }
    }
    activeAnimFrame = requestAnimationFrame(frame);
}

export function zoomToFitNodes(targetNodes) {
    if (!targetNodes || targetNodes.length === 0) return;
    
    let minX = d3.min(targetNodes, d => (d.tx !== undefined ? d.tx : d.x) - (d.displayW || DEFAULT_WIDTH)/2);
    let maxX = d3.max(targetNodes, d => (d.tx !== undefined ? d.tx : d.x) + (d.displayW || DEFAULT_WIDTH)/2);
    let minY = d3.min(targetNodes, d => (d.ty !== undefined ? d.ty : d.y) - (d.displayH || DEFAULT_HEIGHT)/2);
    let maxY = d3.max(targetNodes, d => (d.ty !== undefined ? d.ty : d.y) + (d.displayH || DEFAULT_HEIGHT)/2);
    
    if (minX === undefined || maxX === undefined || minY === undefined || maxY === undefined) {
        return;
    }

    const dx = maxX - minX;
    const dy = maxY - minY;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    
    const topBarHeight = getTopBarHeight();
    const paddingX = 80;
    const paddingTop = topBarHeight + 30;
    const paddingBottom = 40;
    const availW = Math.max(state.width - paddingX * 2, 300);
    const availH = Math.max(state.height - paddingTop - paddingBottom, 300);
    const scaleX = availW / Math.max(dx, 1);
    const scaleY = availH / Math.max(dy, 1);
    let scale = Math.min(scaleX, scaleY);
    
    scale = Math.max(0.08, Math.min(scale, 1.2));
    const targetCenterY = paddingTop + availH / 2;
    
    const transform = d3.zoomIdentity
        .translate(state.width / 2, targetCenterY)
        .scale(scale)
        .translate(-cx, -cy);
        
    state.svg.transition()
        .duration(1000)
        .ease(d3.easeCubicInOut)
        .call(state.zoom.transform, transform);
}

export function applyFilter() {
    const focused = state.nodes.find(n => n.isExpanded);
    
    if (focused) {
        state.simulation.nodes(state.nodes);
        state.simulation.force("link").links(state.links);
        state.nodeGroup.classed("hidden-node", false);
        updateLinks();
        focusAndAlign(focused.id);
        return;
    }

    state.simulation.stop();

    let activeNodes, activeLinks;
    if (state.currentFilter === 'all') {
        activeNodes = state.nodes;
        activeLinks = state.links;

        state.nodes.forEach(n => {
            n.fx = null;
            n.fy = null;
        });

        state.simulation.nodes(activeNodes);
        state.simulation.force("link").links(activeLinks);
        
        state.nodeGroup.classed("hidden-node", false);
        state.nodeGroup.classed("dimmed", false);
        state.link.classed("dimmed", false);
        updateLinks();

        state.simulation.alpha(0.8).restart();
        
        cancelPendingOverviewZoom();
        pendingOverviewZoom = setTimeout(() => {
            pendingOverviewZoom = null;
            if (state.selectedGrade || state.top25Mode || state.nodes.some(n => n.isExpanded)) return;
            zoomToFitNodes(activeNodes);
        }, 300);
    } else {
        activeNodes = state.nodes.filter(n => n.domain === state.currentFilter);
        const activeIds = new Set(activeNodes.map(n => n.id));
        activeLinks = state.links.filter(l => activeIds.has(l.source.id) && activeIds.has(l.target.id));

        const activeGrades = Array.from(new Set(activeNodes.map(n => n.grade)))
            .sort((a, b) => getGradeWeight(a) - getGradeWeight(b));

        const gradeColumns = new Map();
        activeGrades.forEach(g => gradeColumns.set(g, []));
        activeNodes.forEach(n => {
            gradeColumns.get(n.grade).push(n);
        });

        gradeColumns.forEach((colNodes) => {
            colNodes.sort((a, b) => a.id.localeCompare(b.id));
        });

        const centerX = state.width / 2;
        const centerY = state.height / 2;
        const spacingX = DEFAULT_WIDTH + 140;
        const spacingY = DEFAULT_HEIGHT + 50;

        const k = activeGrades.length;

        state.nodes.forEach(n => {
            if (activeNodes.includes(n)) {
                const colIdx = activeGrades.indexOf(n.grade);
                const colNodes = gradeColumns.get(n.grade);
                const rowIdx = colNodes.indexOf(n);
                const m = colNodes.length;

                n.tx = centerX + (colIdx - (k - 1) / 2) * spacingX;
                n.ty = centerY + (rowIdx - (m - 1) / 2) * spacingY;
            } else {
                const angle = Math.random() * 2 * Math.PI;
                n.tx = centerX + Math.cos(angle) * 5000;
                n.ty = centerY + Math.sin(angle) * 5000;
            }
            n.fx = n.tx;
            n.fy = n.ty;
        });

        state.nodeGroup.classed("hidden-node", n => !activeNodes.includes(n));
        state.nodeGroup.classed("dimmed", false);
        state.link.classed("dimmed", false);

        animateLayout(800);
        zoomToFitNodes(activeNodes);
    }
}

export function resetFocus() {
    if (!state.nodes.length || !state.simulation) return;
    if (activeAnimFrame !== null) {
        cancelAnimationFrame(activeAnimFrame);
        activeAnimFrame = null;
    }
    cancelPendingOverviewZoom();
    clearTop25Mode();
    clearColumnHeaders();
    state.selectedGrade = '';
    state.selectedDomain = '';
    clearFilterSelection();
    state.nodes.forEach(n => {
        n.fx = null; n.fy = null;
        n.isExpanded = false;
        n.displayW = DEFAULT_WIDTH;
        n.displayH = DEFAULT_HEIGHT;
    });
    
    state.nodeGroup.select(".node-header").html(d => `
        <span>${d.id}</span>
        <span class="grade-badge">${d.grade}</span>
    `);

    state.nodeGroup.classed("dimmed", false).classed("is-expanded", false).classed("hidden-node", false);
    state.nodeGroup.select(".node-foreign-wrapper").style("width", null).style("height", null);
    state.rects.classed("focused-node", false);
    state.link.classed("dimmed", false).classed("hidden-link", false);
    state.expandedArea.html("");
    
    applyFilter();
    updateStyles();
}

export async function focusAndAlign(nodeId) {
    const centerNode = state.nodes.find(n => n.id === nodeId);
    if (!centerNode || !state.simulation) return;

    state.simulation.stop();
    cancelPendingOverviewZoom();
    hideTooltip();
    clearTop25Mode();
    clearColumnHeaders();
    state.selectedGrade = '';
    state.selectedDomain = '';
    syncFiltersToNode(centerNode);

    state.nodes.forEach(n => { n.isExpanded = false; n.fx = n.x; n.fy = n.y; });
    centerNode.isExpanded = true;
    
    state.nodeGroup.filter(d => d.id === nodeId).raise();
    state.rects.classed("focused-node", d => d.id === nodeId);

    // Make the enlarged card much larger and prominent
    const targetWidth = Math.min(Math.max(state.width * 0.65, 780), 1050);
    
    let detailHTML = '';
    const section = (title, items) => {
        if (!items || !items.length) return '';
        const formatItem = (htmlStr) => {
            if (!htmlStr) return '';
            let res = htmlStr;
            // Ensure nested <ul> and <ol> have both Tailwind list classes and inline styles so bullets/numbers always render
            const ulStyle = 'list-style-type: disc; list-style-position: outside; padding-left: 1.5rem; margin-top: 0.375rem; margin-bottom: 0.375rem;';
            const olStyle = 'list-style-type: decimal; list-style-position: outside; padding-left: 1.5rem; margin-top: 0.375rem; margin-bottom: 0.375rem;';
            const liStyle = 'display: list-item; list-style-type: inherit; margin-top: 0.25rem; margin-bottom: 0.25rem;';

            res = res.replace(/<ul\b([^>]*)>/gi, (match, attrs) => {
                let updated = attrs;
                if (/class=/i.test(updated)) {
                    updated = updated.replace(/class=(["'])(.*?)\1/i, 'class=$1$2 list-disc pl-6 my-1.5 space-y-1$1');
                } else {
                    updated += ' class="list-disc pl-6 my-1.5 space-y-1"';
                }
                if (/style=/i.test(updated)) {
                    updated = updated.replace(/style=(["'])(.*?)\1/i, `style=$1$2; ${ulStyle}$1`);
                } else {
                    updated += ` style="${ulStyle}"`;
                }
                return `<ul${updated}>`;
            });
            res = res.replace(/<ol\b([^>]*)>/gi, (match, attrs) => {
                let updated = attrs;
                if (/class=/i.test(updated)) {
                    updated = updated.replace(/class=(["'])(.*?)\1/i, 'class=$1$2 list-decimal pl-6 my-1.5 space-y-1$1');
                } else {
                    updated += ' class="list-decimal pl-6 my-1.5 space-y-1"';
                }
                if (/style=/i.test(updated)) {
                    updated = updated.replace(/style=(["'])(.*?)\1/i, `style=$1$2; ${olStyle}$1`);
                } else {
                    updated += ` style="${olStyle}"`;
                }
                return `<ol${updated}>`;
            });
            res = res.replace(/<li\b([^>]*)>/gi, (match, attrs) => {
                let updated = attrs;
                if (/style=/i.test(updated)) {
                    updated = updated.replace(/style=(["'])(.*?)\1/i, `style=$1$2; ${liStyle}$1`);
                } else {
                    updated += ` style="${liStyle}"`;
                }
                return `<li${updated}>`;
            });
            return res;
        };
        return `
            <div class="mt-4">
                <b class="text-xs uppercase tracking-wider text-slate-400 font-bold">${title}</b>
                <ul class="list-disc pl-5 text-sm mt-1.5 space-y-2 text-slate-600">
                    ${items.map(i => `<li class="leading-relaxed">${formatItem(i)}</li>`).join('')}
                </ul>
            </div>
        `;
    };

    // Domain & Cluster header
    detailHTML += `
        <div class="mt-4 pb-4 border-b border-slate-100">
            <div class="flex items-center gap-2 mb-1">
                <span class="text-xs uppercase tracking-wider text-slate-400 font-bold">Domain:</span>
                <span class="text-sm font-bold text-blue-600">${centerNode.domain}</span>
            </div>
            ${centerNode.cluster ? `
            <div class="flex items-baseline gap-2 mt-1">
                <span class="text-xs uppercase tracking-wider text-slate-400 font-bold">Cluster:</span>
                <span class="text-xs text-slate-600 font-medium">${centerNode.cluster}</span>
            </div>` : ''}
        </div>
    `;

    // Prerequisites (nodes that directly support centerNode: 1 level)
    const prereqNodes = state.nodes.filter(n => n.supports && n.supports.includes(centerNode.id));
    if (prereqNodes.length > 0) {
        detailHTML += `
            <div class="mt-4 pb-4 border-b border-slate-100">
                <b class="text-xs uppercase tracking-wider text-slate-400 font-bold block mb-2">Prerequisites (Supported By)</b>
                <div class="flex flex-wrap gap-1.5">
                    ${prereqNodes.map(p => `<button onclick="event.stopPropagation(); focusAndAlign('${p.id}')" class="text-xs px-2.5 py-1 font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-md border border-indigo-200 transition cursor-pointer">${p.id}</button>`).join('')}
                </div>
            </div>
        `;
    }

    // Directly Supports (standards centerNode directly supports: 1 level)
    const supportNodes = (centerNode.supports || []).map(id => state.nodes.find(n => n.id === id)).filter(Boolean);
    if (supportNodes.length > 0) {
        detailHTML += `
            <div class="mt-4 pb-4 border-b border-slate-100">
                <b class="text-xs uppercase tracking-wider text-slate-400 font-bold block mb-2">Directly Supports</b>
                <div class="flex flex-wrap gap-1.5">
                    ${supportNodes.map(s => `<button onclick="event.stopPropagation(); focusAndAlign('${s.id}')" class="text-xs px-2.5 py-1 font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-md border border-emerald-200 transition cursor-pointer">${s.id}</button>`).join('')}
                </div>
            </div>
        `;
    }

    // Related standards (from mapping if any)
    const relatedList = Array.from(new Set([
        ...(centerNode.related || []),
        ...state.nodes.filter(n => n.related && n.related.includes(centerNode.id)).map(n => n.id)
    ]));
    if (relatedList.length > 0) {
        detailHTML += `
            <div class="mt-4 pb-4 border-b border-slate-100">
                <b class="text-xs uppercase tracking-wider text-slate-400 font-bold block mb-2">Related Standards</b>
                <div class="flex flex-wrap gap-1.5">
                    ${relatedList.map(c => `<button onclick="event.stopPropagation(); focusAndAlign('${c}')" class="text-xs px-2.5 py-1 font-semibold bg-blue-50 text-blue-600 hover:bg-blue-100 rounded-md border border-blue-100/50 transition cursor-pointer">${c}</button>`).join('')}
                </div>
            </div>
        `;
    }

    detailHTML += section('Clarifications', centerNode.clarifications);
    detailHTML += section('Limitations', centerNode.limitations);
    detailHTML += section('Student Learning Opportunities', centerNode.learning_opps);
    detailHTML += section('Examples', centerNode.examples);
    if (centerNode.rationale) {
        detailHTML += `
            <div class="mt-6">
                <b class="text-xs uppercase tracking-wider text-slate-400 font-bold">Rationale</b>
                <p class="text-sm mt-2 text-slate-600 leading-relaxed">${centerNode.rationale}</p>
            </div>
        `;
    }
    
    // Assign content directly to the target node
    state.nodeGroup.filter(d => d.id === nodeId).select(".node-header").html(`
        <div class="flex items-center gap-2">
            <span class="text-xl font-black">${centerNode.id}</span>
            <span class="grade-badge text-xs px-2.5 py-0.5">${centerNode.grade}</span>
        </div>
        <button onclick="event.stopPropagation(); resetFocus()" class="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-full w-7 h-7 inline-flex items-center justify-center text-base font-bold transition cursor-pointer" title="Close">✕</button>
    `);

    state.nodeGroup.filter(d => d.id !== nodeId).select(".node-header").html(d => `
        <span>${d.id}</span>
        <span class="grade-badge">${d.grade}</span>
    `);

    state.nodeGroup.classed("is-expanded", n => n.id === nodeId);
    state.nodeGroup.select(".node-foreign-wrapper").style("width", null).style("height", null);
    state.expandedArea.filter(d => d.id === nodeId).html(detailHTML);
    state.expandedArea.filter(d => d.id !== nodeId).html("");

    const expandedGroup = state.nodeGroup.filter(d => d.id === nodeId);
    expandedGroup.select("foreignObject").attr("width", targetWidth).attr("height", 3000);
    expandedGroup.select(".node-foreign-wrapper").style("width", targetWidth + "px").style("height", "auto");

    if (window.MathJax) {
        if (window.MathJax.startup && window.MathJax.startup.promise) {
            try {
                await window.MathJax.startup.promise;
            } catch (e) {}
        }
        if (window.MathJax.typesetPromise) {
            try {
                await window.MathJax.typesetPromise([expandedGroup.node()]);
            } catch (err) {
                console.warn("MathJax typeset error:", err);
            }
        }
    }

    const wrapperNode = expandedGroup.select('.node-foreign-wrapper').node();
    const measuredHeight = wrapperNode ? Math.ceil(wrapperNode.scrollHeight || wrapperNode.offsetHeight) : 700;
    if (wrapperNode) {
        wrapperNode.style.width = '';
        wrapperNode.style.height = '';
    }

    // Determine usable vertical viewport (accounting for the stacked fixed top bars)
    const headerHeight = getTopBarHeight();
    const visibleTop = headerHeight + 16;
    const visibleBottom = state.height - 20;
    const visibleHeight = Math.max(visibleBottom - visibleTop, 450);
    const targetCenterY = visibleTop + visibleHeight / 2;

    // Full card height with bottom padding so all content shows up completely
    const targetHeight = measuredHeight + 40;

    // ONLY one level of connections to neighbor standards are visible:
    // 1) Prerequisites (nodes directly supporting centerNode) -> Left
    // 2) Center standard -> Front and Center
    // 3) Standards directly supported by centerNode -> Right
    const visibleIds = new Set([centerNode.id]);
    prereqNodes.forEach(n => visibleIds.add(n.id));
    supportNodes.forEach(n => visibleIds.add(n.id));

    // Sort column cards by grade progression and standard code
    prereqNodes.sort((a, b) => {
        const wa = getGradeWeight(a.grade);
        const wb = getGradeWeight(b.grade);
        if (wa !== wb) return wa - wb;
        return a.id.localeCompare(b.id);
    });

    supportNodes.sort((a, b) => {
        const wa = getGradeWeight(a.grade);
        const wb = getGradeWeight(b.grade);
        if (wa !== wb) return wa - wb;
        return a.id.localeCompare(b.id);
    });

    const centerX = state.width / 2;
    const centerY = state.height / 2;
    const spacingX = (targetWidth / 2) + (DEFAULT_WIDTH / 2) + 70;

    const targetCoords = new Map();

    // Center Node: placed FRONT AND CENTER
    targetCoords.set(centerNode.id, { tx: centerX, ty: centerY });

    // Prerequisites Column (Level -1, left of center)
    if (prereqNodes.length > 0) {
        const gap = 20;
        const totalHeight = prereqNodes.length * DEFAULT_HEIGHT + (prereqNodes.length - 1) * gap;
        let currentY = centerY - totalHeight / 2;
        prereqNodes.forEach(n => {
            targetCoords.set(n.id, {
                tx: centerX - spacingX,
                ty: currentY + DEFAULT_HEIGHT / 2
            });
            currentY += DEFAULT_HEIGHT + gap;
        });
    }

    // Directly Supports Column (Level +1, right of center)
    if (supportNodes.length > 0) {
        const gap = 20;
        const totalHeight = supportNodes.length * DEFAULT_HEIGHT + (supportNodes.length - 1) * gap;
        let currentY = centerY - totalHeight / 2;
        supportNodes.forEach(n => {
            targetCoords.set(n.id, {
                tx: centerX + spacingX,
                ty: currentY + DEFAULT_HEIGHT / 2
            });
            currentY += DEFAULT_HEIGHT + gap;
        });
    }

    // Assign target coordinates to all nodes
    state.nodes.forEach(n => {
        if (visibleIds.has(n.id)) {
            const coords = targetCoords.get(n.id);
            n.tx = coords.tx;
            n.ty = coords.ty;
        } else {
            n.tx = centerX;
            n.ty = centerY;
        }
        n.fx = n.tx;
        n.fy = n.ty;
    });

    // Only 1 level of connections to neighbor standards are visible; all others hidden
    state.nodeGroup.classed("hidden-node", n => !visibleIds.has(n.id));
    state.nodeGroup.classed("dimmed", false);
    state.link.classed("dimmed", false);

    animateLayout(800, nodeId, targetWidth, targetHeight);

    const expandedWrapper = state.nodeGroup.filter(d => d.id === nodeId).select('.node-foreign-wrapper').node();
    if (expandedWrapper) {
        expandedWrapper.scrollTop = 0;
        expandedWrapper.onwheel = (e) => e.stopPropagation();
    }

    // Compute symmetric viewport framing to keep the enlarged card dead center on screen
    let maxHalfW = targetWidth / 2;
    let maxHalfH = targetHeight / 2;

    if (prereqNodes.length > 0) {
        maxHalfW = Math.max(maxHalfW, spacingX + DEFAULT_WIDTH / 2);
        const prereqH = prereqNodes.length * DEFAULT_HEIGHT + (prereqNodes.length - 1) * 20;
        maxHalfH = Math.max(maxHalfH, prereqH / 2);
    }
    if (supportNodes.length > 0) {
        maxHalfW = Math.max(maxHalfW, spacingX + DEFAULT_WIDTH / 2);
        const supportH = supportNodes.length * DEFAULT_HEIGHT + (supportNodes.length - 1) * 20;
        maxHalfH = Math.max(maxHalfH, supportH / 2);
    }

    const paddingX = 80;
    const scaleX = (state.width - paddingX * 2) / (2 * maxHalfW);
    const scaleY = (visibleHeight - 20) / (2 * maxHalfH);
    let scale = Math.min(scaleX, scaleY);
    scale = Math.max(0.40, Math.min(scale, 1.0));

    const transform = d3.zoomIdentity
        .translate(state.width / 2, targetCenterY)
        .scale(scale)
        .translate(-centerX, -centerY);

    state.svg.transition()
        .duration(800)
        .ease(d3.easeCubicInOut)
        .call(state.zoom.transform, transform);
}

export function adjustExpandedCardHeight(nodeId, newTargetH) {
    const node = state.nodes.find(n => n.id === nodeId);
    if (!node) return;
    node.displayH = newTargetH;

    const headerHeight = getTopBarHeight();
    const visibleTop = headerHeight + 16;
    const visibleBottom = state.height - 20;
    const visibleHeight = Math.max(visibleBottom - visibleTop, 450);
    const targetCenterY = visibleTop + visibleHeight / 2;

    const prereqNodes = state.nodes.filter(n => n.supports && n.supports.includes(node.id));
    const supportNodes = (node.supports || []).map(id => state.nodes.find(n => n.id === id)).filter(Boolean);
    const spacingX = (node.displayW / 2) + (DEFAULT_WIDTH / 2) + 70;

    let maxHalfW = node.displayW / 2;
    let maxHalfH = newTargetH / 2;

    if (prereqNodes.length > 0) {
        maxHalfW = Math.max(maxHalfW, spacingX + DEFAULT_WIDTH / 2);
        const prereqH = prereqNodes.length * DEFAULT_HEIGHT + (prereqNodes.length - 1) * 20;
        maxHalfH = Math.max(maxHalfH, prereqH / 2);
    }
    if (supportNodes.length > 0) {
        maxHalfW = Math.max(maxHalfW, spacingX + DEFAULT_WIDTH / 2);
        const supportH = supportNodes.length * DEFAULT_HEIGHT + (supportNodes.length - 1) * 20;
        maxHalfH = Math.max(maxHalfH, supportH / 2);
    }

    const paddingX = 80;
    const scaleX = (state.width - paddingX * 2) / (2 * maxHalfW);
    const scaleY = (visibleHeight - 20) / (2 * maxHalfH);
    let scale = Math.min(scaleX, scaleY);
    scale = Math.max(0.35, Math.min(scale, 1.0));

    const centerX = state.width / 2;
    const centerY = state.height / 2;

    const transform = d3.zoomIdentity
        .translate(state.width / 2, targetCenterY)
        .scale(scale)
        .translate(-centerX, -centerY);

    state.svg.transition()
        .duration(400)
        .ease(d3.easeCubicOut)
        .call(state.zoom.transform, transform);

    updateStyles();
}

export function showTop25Standards(mode = 'supports') {
    if (!state.nodes.length || !state.simulation) return;

    const isPrereqMode = mode === 'prereqs';
    const isTotalMode = mode === 'total';
    const getMetric = (n) => {
        if (isPrereqMode) return n.prereqCount || 0;
        if (isTotalMode) return n.totalSupportCount || 0;
        return n.supportCount || 0;
    };

    state.simulation.stop();
    cancelPendingOverviewZoom();
    hideTooltip();
    clearColumnHeaders();
    state.selectedGrade = '';
    state.selectedDomain = '';
    clearFilterSelection();

    // Exit any expanded single-card state
    state.nodes.forEach(n => {
        n.isExpanded = false;
        n.fx = n.x;
        n.fy = n.y;
    });
    state.nodeGroup.classed("is-expanded", false).classed("dimmed", false);
    state.nodeGroup.select(".node-foreign-wrapper").style("width", null).style("height", null).style("--card-scale", null);
    state.rects.classed("focused-node", false);
    state.link.classed("dimmed", false);

    // Rank standards by selected metric (descending; tie-break by direct support count then code)
    const ranked = [...state.nodes]
        .sort((a, b) => getMetric(b) - getMetric(a) || (b.supportCount || 0) - (a.supportCount || 0) || a.id.localeCompare(b.id));
    const top25 = ranked.slice(0, 25);
    const top25Ids = new Set(top25.map(n => n.id));
    const rankMap = new Map(top25.map((n, i) => [n.id, i + 1]));

    state.top25Mode = mode;
    state.top25Ids = top25Ids;
    setTop25Chrome(mode);

    // Scale card area proportionally to metric using sqrt on linear dimensions
    const minCount = getMetric(top25[top25.length - 1]) || 1;
    const maxCount = Math.max(getMetric(top25[0]) || 1, minCount + 1);
    const maxScale = isTotalMode ? 1.65 : (isPrereqMode ? 1.72 : 1.95);
    const sizeScale = d3.scaleSqrt().domain([minCount, maxCount]).range([1.0, maxScale]);

    const BASE_W = 260;
    const BASE_H = 126;
    const customSizes = new Map();
    const cardScales = new Map();

    top25.forEach(n => {
        const factor = sizeScale(getMetric(n) || minCount);
        const w = Math.round(BASE_W * factor);
        const h = Math.round(BASE_H * factor);
        customSizes.set(n.id, { w, h });
        cardScales.set(n.id, (1 + (factor - 1) * 0.72).toFixed(3));
    });

    // Pack the 25 size-scaled rectangles around the center (#1 in center) with zero overlap
    const centerX = state.width / 2;
    const centerY = state.height / 2;
    const aspect = Math.max(1.25, Math.min(2.0, state.width / Math.max(state.height, 400)));
    const goldenAngle = 2.399963229728653;

    const placed = top25.map((n, i) => {
        const { w, h } = customSizes.get(n.id);
        let x = centerX;
        let y = centerY;
        if (i > 0) {
            const angle = i * goldenAngle;
            const radius = 230 * Math.sqrt(i);
            x = centerX + Math.cos(angle) * radius * aspect;
            y = centerY + Math.sin(angle) * radius / Math.sqrt(aspect);
        }
        return { node: n, x, y, w, h, rank: i };
    });

    const padX = 32;
    const padY = 28;
    const totalIters = 180;

    for (let iter = 0; iter < totalIters; iter++) {
        // Pull gently toward center during early/mid iterations so cluster stays tight
        if (iter < totalIters - 40) {
            const pull = 0.03 * (1 - iter / (totalIters - 40));
            for (let i = 1; i < placed.length; i++) {
                placed[i].x += (centerX - placed[i].x) * pull;
                placed[i].y += (centerY - placed[i].y) * pull * aspect;
            }
        }

        // Exact AABB collision separation
        for (let i = 0; i < placed.length; i++) {
            for (let j = i + 1; j < placed.length; j++) {
                const a = placed[i];
                const b = placed[j];
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const minDistX = (a.w + b.w) / 2 + padX;
                const minDistY = (a.h + b.h) / 2 + padY;
                const overlapX = minDistX - Math.abs(dx);
                const overlapY = minDistY - Math.abs(dy);

                if (overlapX > 0 && overlapY > 0) {
                    // Keep #1 anchored near center; move lower-ranked card slightly more
                    const weightA = i === 0 ? 0.05 : 0.4;
                    const weightB = 1 - weightA;

                    if (overlapX < overlapY) {
                        const sign = dx === 0 ? (j % 2 === 0 ? 1 : -1) : Math.sign(dx);
                        a.x -= sign * overlapX * weightA;
                        b.x += sign * overlapX * weightB;
                    } else {
                        const sign = dy === 0 ? (j % 2 === 0 ? 1 : -1) : Math.sign(dy);
                        a.y -= sign * overlapY * weightA;
                        b.y += sign * overlapY * weightB;
                    }
                }
            }
        }
    }

    const posMap = new Map(placed.map(p => [p.node.id, { tx: p.x, ty: p.y }]));

    state.nodes.forEach(n => {
        if (posMap.has(n.id)) {
            const p = posMap.get(n.id);
            n.tx = p.tx;
            n.ty = p.ty;
        } else {
            n.tx = centerX;
            n.ty = centerY;
        }
        n.fx = n.tx;
        n.fy = n.ty;
    });

    // Update headers, support-count pill, and size-scaled typography
    state.nodeGroup.classed("hidden-node", n => !top25Ids.has(n.id));
    state.nodeGroup.classed("top25-card", n => top25Ids.has(n.id));

    state.nodeGroup.filter(d => top25Ids.has(d.id))
        .select(".node-foreign-wrapper")
        .style("--card-scale", d => cardScales.get(d.id) || "1");

    state.nodeGroup.filter(d => top25Ids.has(d.id))
        .select(".node-header")
        .html(d => `
            <span class="inline-flex items-center"><span class="top25-rank">#${rankMap.get(d.id)}</span><span>${d.id}</span></span>
            <span class="grade-badge">${d.grade}</span>
        `);

    state.nodeGroup.filter(d => !top25Ids.has(d.id))
        .select(".node-header")
        .html(d => `
            <span>${d.id}</span>
            <span class="grade-badge">${d.grade}</span>
        `);

    state.expandedArea.filter(d => top25Ids.has(d.id)).html(d => {
        const count = getMetric(d);
        if (isPrereqMode) {
            return `<span class="top25-prereq-pill">Requires <strong>${count}</strong> standard${count === 1 ? '' : 's'}</span>`;
        }
        if (isTotalMode) {
            const direct = d.supportCount || 0;
            const indirect = Math.max(0, count - direct);
            return `<span class="top25-total-pill"><strong>${count}</strong> total (${direct} direct · ${indirect} indirect)</span>`;
        }
        return `<span class="top25-support-pill">Supports <strong>${count}</strong> standard${count === 1 ? '' : 's'}</span>`;
    });
    state.expandedArea.filter(d => !top25Ids.has(d.id)).html("");

    // Raise larger/higher-ranked cards slightly above links
    top25.slice().reverse().forEach(n => {
        state.nodeGroup.filter(d => d.id === n.id).raise();
    });

    animateLayout(800, null, DEFAULT_WIDTH, DEFAULT_HEIGHT, customSizes);

    // Frame all 25 cards cleanly between top bars and bottom banner
    const headerHeight = getTopBarHeight();
    const topMargin = headerHeight + 22;
    const bottomMargin = 66;
    const sideMargin = 48;

    const minX = d3.min(placed, p => p.x - p.w / 2);
    const maxX = d3.max(placed, p => p.x + p.w / 2);
    const minY = d3.min(placed, p => p.y - p.h / 2);
    const maxY = d3.max(placed, p => p.y + p.h / 2);

    const contentW = Math.max(maxX - minX, 1);
    const contentH = Math.max(maxY - minY, 1);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    const availW = Math.max(state.width - sideMargin * 2, 300);
    const availH = Math.max(state.height - topMargin - bottomMargin, 300);
    const scale = Math.max(0.15, Math.min(availW / contentW, availH / contentH, 1.05));
    const targetCenterY = topMargin + availH / 2;

    const transform = d3.zoomIdentity
        .translate(state.width / 2, targetCenterY)
        .scale(scale)
        .translate(-cx, -cy);

    state.svg.transition()
        .duration(800)
        .ease(d3.easeCubicInOut)
        .call(state.zoom.transform, transform);

    if (window.MathJax && window.MathJax.typesetPromise) {
        const visibleEls = state.nodeGroup.filter(d => top25Ids.has(d.id)).nodes();
        if (visibleEls.length) {
            MathJax.typesetPromise(visibleEls).catch(() => {});
        }
    }
}

export function toggleTop25View(mode = 'supports') {
    if (state.top25Mode === mode) {
        resetFocus();
    } else {
        showTop25Standards(mode);
    }
}

export function filterByGradeDomain(grade = '', domain = '') {
    if (!state.nodes.length || !state.simulation) return;

    if (!grade) {
        resetFocus();
        return;
    }

    state.simulation.stop();
    cancelPendingOverviewZoom();
    hideTooltip();
    clearTop25Mode();
    clearColumnHeaders();

    state.selectedGrade = grade;
    state.selectedDomain = domain || '';
    syncFiltersToSelection(grade, state.selectedDomain, '');

    // Exit any expanded single-card state
    state.nodes.forEach(n => {
        n.isExpanded = false;
        n.fx = n.x;
        n.fy = n.y;
    });

    state.nodeGroup.select(".node-header").html(d => `
        <span>${d.id}</span>
        <span class="grade-badge">${d.grade}</span>
    `);
    state.nodeGroup.classed("is-expanded", false).classed("dimmed", false);
    state.nodeGroup.select(".node-foreign-wrapper").style("width", null).style("height", null);
    state.rects.classed("focused-node", false);
    state.link.classed("dimmed", false);
    state.expandedArea.html("");

    const matchingNodes = state.nodes.filter(n =>
        n.grade === grade && (!state.selectedDomain || n.domain === state.selectedDomain)
    );
    const matchingIds = new Set(matchingNodes.map(n => n.id));

    const centerX = state.width / 2;
    const centerY = state.height / 2;

    let minX, maxX, minY, maxY;

    if (!state.selectedDomain) {
        // Grade / Course view: organize standards into Domain / ʻŌpaʻa columns with clickable headers
        const orderedDomains = getDomainsForGrade(grade);
        const colMap = new Map(orderedDomains.map(d => [d, []]));
        matchingNodes.forEach(n => {
            if (!colMap.has(n.domain)) colMap.set(n.domain, []);
            colMap.get(n.domain).push(n);
        });

        const columns = Array.from(colMap.entries()).filter(([, list]) => list.length > 0);
        columns.forEach(([, list]) => {
            list.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
        });

        const spacingX = DEFAULT_WIDTH + 76;
        const spacingY = DEFAULT_HEIGHT + 34;
        const maxRows = Math.max(1, ...columns.map(([, list]) => list.length));
        const totalGridH = (maxRows - 1) * spacingY + DEFAULT_HEIGHT;
        const startY = centerY - totalGridH / 2 + DEFAULT_HEIGHT / 2;
        const colCount = columns.length;

        const headerHeight = 52;
        const headerGap = 22;
        const headerLayer = state.g.append("g").attr("class", "column-headers-layer");

        columns.forEach(([colDomain, list], colIdx) => {
            const colX = centerX + (colIdx - (colCount - 1) / 2) * spacingX;
            const headerY = startY - DEFAULT_HEIGHT / 2 - headerGap - headerHeight;

            // Clickable Domain / ʻŌpaʻa header above each column
            const fo = headerLayer.append("foreignObject")
                .attr("x", colX - DEFAULT_WIDTH / 2)
                .attr("y", headerY)
                .attr("width", DEFAULT_WIDTH)
                .attr("height", headerHeight);

            fo.append("xhtml:div")
                .attr("class", "column-domain-header")
                .attr("title", `Filter to ${colDomain}`)
                .html(`<span>${colDomain}</span><span class="column-domain-count">${list.length}</span>`)
                .on("click", (event) => {
                    event.stopPropagation();
                    filterByGradeDomain(grade, colDomain);
                });

            list.forEach((n, rowIdx) => {
                n.tx = colX;
                n.ty = startY + rowIdx * spacingY;
            });
        });

        const totalGridW = (colCount - 1) * spacingX + DEFAULT_WIDTH;
        minX = centerX - totalGridW / 2;
        maxX = centerX + totalGridW / 2;
        minY = startY - DEFAULT_HEIGHT / 2 - headerGap - headerHeight;
        maxY = startY + (maxRows - 1) * spacingY + DEFAULT_HEIGHT / 2;
    } else {
        // Single Domain / ʻŌpaʻa view: clean balanced grid of the matching standards
        matchingNodes.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
        const count = matchingNodes.length;
        const cols = count <= 3 ? Math.max(count, 1) : (count <= 4 ? 2 : (count <= 6 ? 3 : 4));
        const rows = Math.ceil(count / cols);
        const spacingX = DEFAULT_WIDTH + 72;
        const spacingY = DEFAULT_HEIGHT + 52;

        matchingNodes.forEach((n, idx) => {
            const row = Math.floor(idx / cols);
            const rowItems = Math.min(cols, count - row * cols);
            const col = idx % cols;
            n.tx = centerX + (col - (rowItems - 1) / 2) * spacingX;
            n.ty = centerY + (row - (rows - 1) / 2) * spacingY;
        });

        const totalGridW = (Math.min(cols, count) - 1) * spacingX + DEFAULT_WIDTH;
        const totalGridH = (rows - 1) * spacingY + DEFAULT_HEIGHT;
        minX = centerX - totalGridW / 2;
        maxX = centerX + totalGridW / 2;
        minY = centerY - totalGridH / 2;
        maxY = centerY + totalGridH / 2;
    }

    state.nodes.forEach(n => {
        if (!matchingIds.has(n.id)) {
            n.tx = centerX;
            n.ty = centerY;
        }
        n.fx = n.tx;
        n.fy = n.ty;
    });

    state.nodeGroup.classed("hidden-node", n => !matchingIds.has(n.id));
    animateLayout(700);

    // Frame all matching cards cleanly between the stacked top bars and bottom status pill
    const topMargin = getTopBarHeight() + 26;
    const bottomMargin = 68;
    const sideMargin = 48;

    const contentW = Math.max(maxX - minX, 1);
    const contentH = Math.max(maxY - minY, 1);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    const availW = Math.max(state.width - sideMargin * 2, 300);
    const availH = Math.max(state.height - topMargin - bottomMargin, 280);
    const maxZoom = state.selectedDomain ? 1.15 : 1.0;
    const scale = Math.max(0.2, Math.min(availW / contentW, availH / contentH, maxZoom));
    const targetCenterY = topMargin + availH / 2;

    const transform = d3.zoomIdentity
        .translate(state.width / 2, targetCenterY)
        .scale(scale)
        .translate(-cx, -cy);

    state.svg.transition()
        .duration(700)
        .ease(d3.easeCubicInOut)
        .call(state.zoom.transform, transform);

    // Show contextual status banner at bottom
    const gradeColor = colors[grade] || '#2563eb';
    const isHS = ['Geometry', 'Algebra 1', 'Algebra 2', 'Quantitative Reasoning'].includes(grade);
    const count = matchingNodes.length;
    if (!state.selectedDomain) {
        setStatusBanner(
            `<span class="inline-block w-2.5 h-2.5 rounded-full flex-shrink-0" style="background:${gradeColor}"></span>` +
            `<span><strong>${grade}</strong> · ${count} standard${count === 1 ? '' : 's'} · Choose ${isHS ? 'an ʻŌpaʻa' : 'a Domain'} or click any card to inspect</span>`
        );
    } else {
        setStatusBanner(
            `<span class="inline-block w-2.5 h-2.5 rounded-full flex-shrink-0" style="background:${gradeColor}"></span>` +
            `<span><strong>${grade}</strong> › ${state.selectedDomain} · ${count} standard${count === 1 ? '' : 's'} · Choose a Standard or click any card to inspect</span>`
        );
    }

    if (window.MathJax && window.MathJax.typesetPromise) {
        const visibleEls = state.nodeGroup.filter(d => matchingIds.has(d.id)).nodes();
        if (visibleEls.length) {
            MathJax.typesetPromise(visibleEls).catch(() => {});
        }
    }
}
