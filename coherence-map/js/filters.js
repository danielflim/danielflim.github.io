import { state } from './state.js';

// Exact display order requested: Kindergarten, Grade 1..8, Geometry, Algebra 1, Algebra 2, Quantitative Reasoning
const GRADE_SELECT_ORDER = [
    'Kindergarten',
    'Grade 1',
    'Grade 2',
    'Grade 3',
    'Grade 4',
    'Grade 5',
    'Grade 6',
    'Grade 7',
    'Grade 8',
    'Geometry',
    'Algebra 1',
    'Algebra 2',
    'Quantitative Reasoning'
];

const HS_COURSES = new Set(['Geometry', 'Algebra 1', 'Algebra 2', 'Quantitative Reasoning']);

const GRADE_DISPLAY_LABELS = {
    'Geometry': 'Geometry + Probability',
    'Algebra 1': 'Algebra 1 + Data Analytics'
};

function getGradeDisplayLabel(grade) {
    return GRADE_DISPLAY_LABELS[grade] || grade;
}

function getElements() {
    return {
        gradeSelect: document.getElementById('grade-select'),
        domainSelect: document.getElementById('domain-select'),
        domainLabel: document.getElementById('domain-select-label'),
        standardSelect: document.getElementById('standard-select')
    };
}

function stripMarkup(html) {
    if (!html) return '';
    return html
        .replace(/<[^>]*>/g, ' ')
        .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

export function getDomainsForGrade(grade) {
    if (!grade) return [];
    const domains = [];
    const seen = new Set();
    state.nodes.forEach(n => {
        if (n.grade === grade && n.domain && !seen.has(n.domain)) {
            seen.add(n.domain);
            domains.push(n.domain);
        }
    });
    // Keep natural ʻŌpaʻa numbering order if present; otherwise preserve sheet order
    const hasOpaa = domains.some(d => /ʻ?Ōpaʻa\s+\d+/i.test(d));
    if (hasOpaa) {
        domains.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    }
    return domains;
}

function getStandardsForGradeAndDomain(grade, domain) {
    if (!grade || !domain) return [];
    return state.nodes
        .filter(n => n.grade === grade && n.domain === domain)
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

function populateDomains(grade, selectedDomain = '') {
    const { domainSelect, domainLabel } = getElements();
    if (!domainSelect) return;

    const isHS = HS_COURSES.has(grade);
    if (domainLabel) {
        domainLabel.textContent = !grade ? 'Domain / ʻŌpaʻa' : (isHS ? 'ʻŌpaʻa' : 'Domain');
    }

    const placeholder = !grade
        ? 'Select Domain / ʻŌpaʻa...'
        : (isHS ? 'Select ʻŌpaʻa...' : 'Select Domain...');

    domainSelect.innerHTML = '';
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = placeholder;
    domainSelect.appendChild(defaultOpt);

    if (!grade) {
        domainSelect.disabled = true;
        domainSelect.value = '';
        return;
    }

    const domains = getDomainsForGrade(grade);
    domains.forEach(domain => {
        const opt = document.createElement('option');
        opt.value = domain;
        opt.textContent = domain;
        domainSelect.appendChild(opt);
    });

    domainSelect.disabled = domains.length === 0;
    domainSelect.value = selectedDomain && domains.includes(selectedDomain) ? selectedDomain : '';
}

function populateStandards(grade, domain, selectedStandardId = '') {
    const { standardSelect } = getElements();
    if (!standardSelect) return;

    standardSelect.innerHTML = '';
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = 'Select Standard...';
    standardSelect.appendChild(defaultOpt);

    if (!grade || !domain) {
        standardSelect.disabled = true;
        standardSelect.value = '';
        return;
    }

    const standards = getStandardsForGradeAndDomain(grade, domain);
    standards.forEach(n => {
        const opt = document.createElement('option');
        opt.value = n.id;
        const snippet = stripMarkup(n.description);
        const truncated = snippet.length > 68 ? snippet.slice(0, 68) + '...' : snippet;
        opt.textContent = truncated ? `${n.id} — ${truncated}` : n.id;
        standardSelect.appendChild(opt);
    });

    standardSelect.disabled = standards.length === 0;
    standardSelect.value = selectedStandardId && standards.some(n => n.id === selectedStandardId)
        ? selectedStandardId
        : '';
}

export function initFilters({ onGradeChange, onDomainChange, onStandardChange } = {}) {
    const { gradeSelect, domainSelect, standardSelect } = getElements();
    if (!gradeSelect || !domainSelect || !standardSelect) return;

    // Populate Grade / Course options using the exact requested order, including only grades present in data
    const presentGrades = new Set(state.nodes.map(n => n.grade).filter(Boolean));
    const orderedGrades = GRADE_SELECT_ORDER.filter(g => presentGrades.has(g));
    // Include any unexpected extra grades at the end so nothing is ever lost
    presentGrades.forEach(g => {
        if (!orderedGrades.includes(g) && g !== '?') {
            orderedGrades.push(g);
        }
    });

    gradeSelect.innerHTML = '';
    const defaultGradeOpt = document.createElement('option');
    defaultGradeOpt.value = '';
    defaultGradeOpt.textContent = 'Select Grade / Course...';
    gradeSelect.appendChild(defaultGradeOpt);

    orderedGrades.forEach(grade => {
        const opt = document.createElement('option');
        opt.value = grade;
        opt.textContent = getGradeDisplayLabel(grade);
        gradeSelect.appendChild(opt);
    });

    populateDomains('');
    populateStandards('', '');

    gradeSelect.addEventListener('change', () => {
        const grade = gradeSelect.value;
        populateDomains(grade);
        populateStandards(grade, '');
        if (typeof onGradeChange === 'function') {
            onGradeChange(grade);
        }
    });

    domainSelect.addEventListener('change', () => {
        const grade = gradeSelect.value;
        const domain = domainSelect.value;
        populateStandards(grade, domain);
        if (typeof onDomainChange === 'function') {
            onDomainChange(grade, domain);
        }
    });

    standardSelect.addEventListener('change', () => {
        const grade = gradeSelect.value;
        const domain = domainSelect.value;
        const standardId = standardSelect.value;
        if (typeof onStandardChange === 'function') {
            onStandardChange(grade, domain, standardId);
        }
    });
}

export function syncFiltersToSelection(grade = '', domain = '', standardId = '') {
    const { gradeSelect } = getElements();
    if (!gradeSelect) return;

    if (!grade) {
        clearFilterSelection();
        return;
    }

    // Ensure the grade exists as an option (defensive fallback)
    if (!Array.from(gradeSelect.options).some(o => o.value === grade)) {
        const opt = document.createElement('option');
        opt.value = grade;
        opt.textContent = getGradeDisplayLabel(grade);
        gradeSelect.appendChild(opt);
    }

    gradeSelect.value = grade;
    populateDomains(grade, domain);
    populateStandards(grade, domain, standardId);
}

export function syncFiltersToNode(node) {
    if (!node) {
        clearFilterSelection();
        return;
    }
    syncFiltersToSelection(node.grade || '', node.domain || '', node.id || '');
}

export function clearFilterSelection() {
    const { gradeSelect } = getElements();
    if (!gradeSelect) return;
    gradeSelect.value = '';
    populateDomains('');
    populateStandards('', '');
}
