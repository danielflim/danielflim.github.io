/**
 * search-filter.js - Search input, category dropdown filters, and view mode toggling
 */

// Post-fetch handler to populate UI controls and trigger first render
function processDataAndRender() {
    const spinner = document.getElementById('loading-spinner');
    if (spinner) spinner.classList.add('hidden');
    populateFilterDropdowns();
    handleSearchFilter();
}

// Populate Standards dropdown dynamically based on dataset metadata
function populateFilterDropdowns() {
    const standardSelect = document.getElementById('standard-filter');
    if (!standardSelect) return;

    // Preserve current selection if any
    const currentStandard = standardSelect.value;

    // Extract unique Standards (comma split)
    const standardsSet = new Set();
    allDatasets.forEach(d => {
        if (d.Standard && d.Standard !== 'None Specified') {
            d.Standard.split(',').forEach(s => {
                const trimmed = s.trim();
                if (trimmed && trimmed.toLowerCase() !== 'none specified') {
                    standardsSet.add(trimmed);
                }
            });
        }
    });

    // Populate Standards Dropdown
    standardSelect.innerHTML = '<option value="">All Standards</option>';
    Array.from(standardsSet)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
        .forEach(std => {
            const opt = document.createElement('option');
            opt.value = std;
            opt.textContent = std;
            standardSelect.appendChild(opt);
        });

    if (standardsSet.has(currentStandard)) {
        standardSelect.value = currentStandard;
    } else {
        standardSelect.value = '';
    }
}

// Main search and filter handler
function handleSearchFilter() {
    const searchInput = document.getElementById('search-input');
    const query = searchInput ? searchInput.value.toLowerCase().trim() : '';
    const subtypeFilter = document.getElementById('subtype-filter') ? document.getElementById('subtype-filter').value : '';
    const standardFilter = document.getElementById('standard-filter') ? document.getElementById('standard-filter').value : '';
    const researchFilter = document.getElementById('research-filter') ? document.getElementById('research-filter').value : '';

    // Toggle clear search button visibility
    const clearBtn = document.getElementById('clear-search');
    if (clearBtn) {
        if (query.length > 0) {
            clearBtn.classList.remove('hidden');
        } else {
            clearBtn.classList.add('hidden');
        }
    }

    // Filter implementation
    filteredDatasets = allDatasets.filter(item => {
        // Search over Name, Grade, Subject, Type, Subtype, Standard, Description
        const matchesSearch = !query || (
            (item.Name && item.Name.toLowerCase().includes(query)) ||
            (item.Grade && item.Grade.toLowerCase().includes(query)) ||
            (item.Subject && item.Subject.toLowerCase().includes(query)) ||
            (item.Type && item.Type.toLowerCase().includes(query)) ||
            (item.Subtype && item.Subtype.toLowerCase().includes(query)) ||
            (item.Standard && item.Standard.toLowerCase().includes(query)) ||
            (item.Description && item.Description.toLowerCase().includes(query))
        );

        // Specific dropdown filters (comma-delimited exact token match)
        const matchesSubtype = !subtypeFilter || (
            item.Subtype &&
            item.Subtype.split(',').some(s => s.trim().toLowerCase() === subtypeFilter.toLowerCase())
        );

        const matchesStandard = !standardFilter || (
            item.Standard &&
            item.Standard.split(',').some(s => s.trim().toLowerCase() === standardFilter.toLowerCase())
        );

        const matchesResearch = !researchFilter || (
            researchFilter === '1'
                ? Number(String(item.Research ?? '').trim()) === 1
                : String(item.Research ?? '').trim() === researchFilter
        );

        return matchesSearch && matchesSubtype && matchesStandard && matchesResearch;
    });

    // Update UI elements
    const resultsCountEl = document.getElementById('results-count');
    if (resultsCountEl) resultsCountEl.textContent = filteredDatasets.length;
    
    const isFiltered = query !== '' || subtypeFilter !== '' || standardFilter !== '' || researchFilter !== '';
    const activeLabelEl = document.getElementById('filter-active-label');
    const resetBtnEl = document.getElementById('reset-filters-btn');
    if (activeLabelEl) activeLabelEl.classList.toggle('hidden', !isFiltered);
    if (resetBtnEl) resetBtnEl.classList.toggle('hidden', !isFiltered);

    renderDatasets();
}

// Clear search input box
function clearSearch() {
    const searchInput = document.getElementById('search-input');
    if (searchInput) searchInput.value = '';
    handleSearchFilter();
}

// Reset all search and filter dropdowns
function resetAllFilters() {
    const searchInput = document.getElementById('search-input');
    const subtypeFilter = document.getElementById('subtype-filter');
    const standardFilter = document.getElementById('standard-filter');
    const researchFilter = document.getElementById('research-filter');

    if (searchInput) searchInput.value = '';
    if (subtypeFilter) subtypeFilter.value = '';
    if (standardFilter) standardFilter.value = '';
    if (researchFilter) researchFilter.value = '';
    handleSearchFilter();
}

// Toggle grid and list views
function setViewMode(mode) {
    viewMode = mode;
    const btnGrid = document.getElementById('btn-grid-view');
    const btnList = document.getElementById('btn-list-view');

    if (btnGrid && btnList) {
        if (mode === 'grid') {
            btnGrid.className = 'px-3 py-2 text-xs font-semibold rounded-lg bg-white shadow-sm text-blue-600 transition flex items-center gap-1.5';
            btnList.className = 'px-3 py-2 text-xs font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition flex items-center gap-1.5';
        } else {
            btnList.className = 'px-3 py-2 text-xs font-semibold rounded-lg bg-white shadow-sm text-blue-600 transition flex items-center gap-1.5';
            btnGrid.className = 'px-3 py-2 text-xs font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition flex items-center gap-1.5';
        }
    }

    renderDatasets();
}
