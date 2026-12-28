import { createHash } from 'node:crypto';
export const CONSULTATION_MAX_TRANSPORT_BYTES = 8 * 1024 * 1024;
export function isConsultationNotebookId(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value) &&
        !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value)
    );
}
export const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,255}$/i.test(id);
export interface BrowserSourcePlan {
    available: string[];
    selected: string[];
    temporary: string[];
}

export const sourceModes = ['all', 'selected', 'current'] as const;
export interface SourceOptions {
    sourceMode?: (typeof sourceModes)[number];
    sourceIds?: string[];
    sourceNames?: string[];
}

export type SourceChoice = SourceOptions & Required<Pick<SourceOptions, 'sourceMode'>>;

/** The browser resolves these selectors against its own inventory. Never accept a caller's inventory here. */
export function parseSourceOptions(input: { [K in keyof SourceOptions]?: unknown }): SourceChoice | undefined {
    const { sourceMode, sourceIds, sourceNames } = input;
    if (sourceMode !== 'selected') {
        if (sourceIds !== undefined || sourceNames !== undefined ||
            (sourceMode !== undefined && sourceMode !== 'all' && sourceMode !== 'current'))
            throw new Error('Modo de fontes inválido.');
        return sourceMode === undefined ? undefined : { sourceMode };
    }
    const selectors = (items: unknown, validate: (s: string) => boolean): string[] => {
        if (items === undefined) return [];
        if (!Array.isArray(items) || !items.length || items.length > 1200 ||
            !Array.from(items).every(s => typeof s === 'string' && validate(s)) ||
            new Set(items).size !== items.length) throw new Error('Lista de fontes inválida.');
        return [...items];
    };
    const ids = selectors(sourceIds, validId);
    const names = selectors(sourceNames, s => s.length <= 512 && !!s.trim() && s === s.trim());
    if ((!ids.length && !names.length) || ids.length + names.length > 1200)
        throw new Error('Informe as fontes desejadas.');
    return { sourceMode, ...(ids.length ? { sourceIds: ids } : {}), ...(names.length ? { sourceNames: names } : {}) };
}

function parseSourcePlan(value: unknown): BrowserSourcePlan {
    const plan = record(value);
    const valid = (ids: unknown): ids is string[] =>
        Array.isArray(ids) && ids.length <= 1200 && ids.every(validId) && new Set(ids).size === ids.length;
    if (
        !plan ||
        !valid(plan.available) ||
        !valid(plan.selected) ||
        !valid(plan.temporary) ||
        !plan.selected.length ||
        plan.selected.some((id) => !(plan.available as string[]).includes(id)) ||
        plan.temporary.some((id) => !(plan.selected as string[]).includes(id))
    )
        throw new Error('Seleção de fontes inválida.');
    return { available: plan.available, selected: plan.selected, temporary: plan.temporary };
}

export const responseLengths = ['default', 'longer', 'shorter'] as const;
export type ResponseLength = (typeof responseLengths)[number];
export function isResponseLength(value: unknown): value is ResponseLength {
    return responseLengths.some((length) => length === value);
}

export interface ConsultationRequest {
    notebookId: string;
    question: string;
    timeoutSeconds: number;
    /** Omit to keep the notebook's saved setting. Explicit values persist in NotebookLM. */
    responseLength?: ResponseLength;
    /** Query-time permissions. Each omitted permission is off, regardless of the current UI. */
    webSearch?: boolean;
    googleDrive?: boolean;
    sourcePlan?: BrowserSourcePlan;
}
function record(value: unknown): Record<string, unknown> | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
}

export function parseRequest(value: unknown, defaultNotebookId?: string): ConsultationRequest {
    const input = record(value);
    const notebookId = input?.notebookId ?? defaultNotebookId;
    const question = input?.question;
    const timeoutSeconds = input?.timeoutSeconds ?? 300;
    if (!isConsultationNotebookId(notebookId)) {
        throw new Error('Informe o UUID de um notebook autorizado.');
    }
    if (typeof question !== 'string' || !question.trim() || question.length > 3500) {
        throw new Error('question deve conter de 1 a 3500 caracteres.');
    }
    if (
        typeof timeoutSeconds !== 'number' ||
        !Number.isInteger(timeoutSeconds) ||
        timeoutSeconds < 30 ||
        timeoutSeconds > 600
    ) {
        throw new Error('timeoutSeconds deve ser um inteiro entre 30 e 600.');
    }
    const webSearch = input && Object.hasOwn(input, 'webSearch') ? input.webSearch : undefined;
    const googleDrive = input && Object.hasOwn(input, 'googleDrive') ? input.googleDrive : undefined;
    if ((webSearch !== undefined && typeof webSearch !== 'boolean') ||
        (googleDrive !== undefined && typeof googleDrive !== 'boolean'))
        throw new Error('webSearch e googleDrive devem ser booleanos.');
    const responseLength = input?.responseLength;
    if (responseLength !== undefined && !isResponseLength(responseLength))
        throw new Error('responseLength deve ser default, longer ou shorter.');
    return {
        notebookId,
        ...(responseLength !== undefined ? { responseLength } : {}),
        ...(webSearch !== undefined ? { webSearch } : {}),
        ...(googleDrive !== undefined ? { googleDrive } : {}),
        question: question.trim(),
        timeoutSeconds,
        ...(input?.sourcePlan === undefined ? {} : { sourcePlan: parseSourcePlan(input.sourcePlan) }),
    };
}

export function fingerprint(value: unknown) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function sameIds(ids: string[], expected: string[]) {
    const unique = new Set(ids);
    return (
        ids.length === expected.length &&
        ids.length === unique.size &&
        new Set(expected).size === expected.length &&
        expected.every((id) => unique.has(id))
    );
}
export function diagramType(code: string): string | null {
    const first = code.split(/\r?\n/).find((line) => line.trim() && !line.trimStart().startsWith('%%'));
    const type = first?.trim().match(/^[A-Za-z][A-Za-z0-9_-]*/)?.[0];
    if (!type) return null;
    if (type === 'graph') return 'flowchart';
    const known =
        /^(?:sequenceDiagram|flowchart|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph|requirementDiagram|quadrantChart|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|sankey-beta|xychart-beta|block-beta|packet-beta|architecture-beta|kanban)$/i;
    return known.test(type) ? type : null;
}
