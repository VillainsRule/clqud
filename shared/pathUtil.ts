export const getExt = (filename: string) => filename.slice(filename.lastIndexOf('.') + 1).toLowerCase();
export const getName = (filename: string) => filename.slice(0, filename.lastIndexOf('.'));
export const getNameExt = (fullPath: string) => fullPath.slice(fullPath.lastIndexOf('/') + 1);

export const isReservedName = (name: string) => {
    const lower = name.toLowerCase();
    return lower === '.ds_store' || lower === '.maxsize' || lower.endsWith('.auth') || lower.endsWith('.expires');
};

export const isValidName = (input: string, nodeType: 'folder' | 'file') => {
    const name = getNameExt(input);

    if (!input.trim()) return false;
    else if (input.includes(' ')) return false;
    else if (input.split('/').some(isReservedName)) return false;
    else if (name.startsWith('.') || input.startsWith('.') || input.endsWith('.')) return false;
    else if (nodeType === 'folder' && input.includes('.')) return false;
    else if (nodeType === 'file' && input.includes('..')) return false;
    else return true;
};