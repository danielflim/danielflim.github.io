import { IMG_PREFIX, domainMap, gradeOrder, DEFAULT_WIDTH, DEFAULT_HEIGHT } from './config.js?v=12';

const PREREQ_LEVEL = {
    'Kindergarten': 0,
    'Grade 1': 1,
    'Grade 2': 2,
    'Grade 3': 3,
    'Grade 4': 4,
    'Grade 5': 5,
    'Grade 6': 6,
    'Grade 7': 7,
    'Grade 8': 8,
    'Geometry': 9,
    'Algebra 1': 9,
    'Algebra 2': 10,
    'Quantitative Reasoning': 11,
    'High School': 12
};

export function getOpaaNumber(node) {
    if (!node) return null;
    if (node.domain) {
        const dm = node.domain.match(/ʻ?[ŌO]paʻ?a\s+(\d+)/i);
        if (dm) return parseInt(dm[1], 10);
    }
    if (node.id) {
        const cm = node.id.match(/^(?:A1|A2|G|QR)\.(\d+)\./i);
        if (cm) return parseInt(cm[1], 10);
    }
    return null;
}

export function isValidPrerequisite(prereqNode, targetNode) {
    if (!prereqNode || !targetNode) return false;
    if (prereqNode.id === targetNode.id) return false;

    const pLevel = PREREQ_LEVEL[prereqNode.grade];
    const tLevel = PREREQ_LEVEL[targetNode.grade];
    if (pLevel !== undefined && tLevel !== undefined && pLevel > tLevel) {
        return false;
    }

    // Within the same high school course, a later ʻŌpaʻa cannot serve as a prerequisite for an earlier ʻŌpaʻa
    if (prereqNode.grade === targetNode.grade) {
        const pOpaa = getOpaaNumber(prereqNode);
        const tOpaa = getOpaaNumber(targetNode);
        if (pOpaa !== null && tOpaa !== null && pOpaa > tOpaa) {
            return false;
        }
    }

    return true;
}

export function getGradeFromCode(code, gradeStr) {
    if (gradeStr) {
        const s = gradeStr.trim().toLowerCase();
        if (s.includes('kindergarten') || s === 'k') return 'Kindergarten';
        if (s.includes('algebra 1') || s.includes('algebra i') && !s.includes('algebra ii')) return 'Algebra 1';
        if (s.includes('algebra 2') || s.includes('algebra ii')) return 'Algebra 2';
        if (s.includes('geometry')) return 'Geometry';
        if (s.includes('quantitative reasoning') || s === 'qr') return 'Quantitative Reasoning';
        const m = s.match(/\d+/);
        if (m) return `Grade ${m[0]}`;
        if (s.includes('hs') || s.includes('high')) return 'High School';
    }
    if (code) {
        const c = code.trim();
        if (c.startsWith('K.') || c.startsWith('K-') || c === 'K') return 'Kindergarten';
        if (c.startsWith('A1.') || c.startsWith('A1-')) return 'Algebra 1';
        if (c.startsWith('A2.') || c.startsWith('A2-')) return 'Algebra 2';
        if (c.startsWith('G.') || c.startsWith('G-')) return 'Geometry';
        if (c.startsWith('QR.') || c.startsWith('QR-')) return 'Quantitative Reasoning';
        const m = c.match(/^(\d+)\./);
        if (m) return `Grade ${m[1]}`;
        if (c.startsWith('HS.') || c.startsWith('HSA') || c.startsWith('HSF') || c.startsWith('HSG') || c.startsWith('HSS')) return 'High School';
    }
    return '?';
}

export function inferDomain(code) {
    if (!code) return 'Other';
    const parts = code.split('.');
    if (parts.length >= 2) {
        const d = parts[1];
        if (domainMap[d]) return domainMap[d];
    }
    if (code.includes('G-')) return 'Geometry';
    return 'Other';
}

export function getGradeWeight(g) {
    return gradeOrder[g] !== undefined ? gradeOrder[g] : 99;
}

export function fixImagePaths(html) {
    if (!html) return "";
    return html.replace(/src=["'](?!(?:https?:\/\/))([^"']+)["']/gi, (match, p1) => {
        return `src="${IMG_PREFIX}${p1}"`;
    });
}

export function getIntersection(rect, other) {
    const w = (rect.displayW || DEFAULT_WIDTH) / 2;
    const h = (rect.displayH || DEFAULT_HEIGHT) / 2;
    const dx = other.x - rect.x;
    const dy = other.y - rect.y;
    if (dx === 0 && dy === 0) return { x: rect.x, y: rect.y };
    const tanPhi = h / w;
    const tanTheta = Math.abs(dy / dx);
    let qx, qy;
    if (tanTheta <= tanPhi) {
        qx = w * Math.sign(dx);
        qy = qx * (dy / dx);
    } else {
        qy = h * Math.sign(dy);
        qx = qy * (dx / dy);
    }
    return { x: rect.x + qx, y: rect.y + qy };
}
