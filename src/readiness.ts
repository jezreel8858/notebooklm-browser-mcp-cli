import type { BrowserFailureCode, BrowserHistoryPolicy } from './core.ts';
import type { checkBrowserNotebook } from './ui.ts';
type Observation = Pick<
    Awaited<ReturnType<typeof checkBrowserNotebook>>,
    | 'history_stable'
    | 'chat_layout_known'
    | 'draft_present'
    | 'composer_idle'
    | 'prior_user_turns'
    | 'prior_answers'
    | 'history_control'
    | 'fresh_chat_control'
    | 'selected_sources'
    | 'source_identity'
    | 'previous_answer'
> & { clear_history_control?: boolean };

/** A history menu is only a possible route. Submission still has to prove an empty chat. */
export function browserReadiness(
    result: Observation,
    history: BrowserHistoryPolicy,
    linked: boolean,
    clear?: () => boolean,
) {
    const empty = result.prior_user_turns === 0 && result.prior_answers === 0;
    const mayClear =
        linked &&
        clear &&
        result.clear_history_control &&
        result.prior_user_turns === result.prior_answers &&
        result.previous_answer?.complete;
    const fresh = empty
        ? 'empty'
        : result.fresh_chat_control
          ? 'new_chat'
          : result.history_control
            ? 'menu'
            : mayClear
              ? 'clear_history'
              : null;
    let failure: BrowserFailureCode | undefined;
    if (!result.chat_layout_known) failure = 'browser_chat_layout';
    else if (!result.history_stable) failure = 'browser_history_unstable';
    else if (result.draft_present) failure = 'browser_draft_present';
    else if ((linked && history !== 'fresh') || (history === 'fresh' && !fresh)) failure = 'browser_fresh_chat';
    else if (linked ? !result.source_identity?.matched : !result.selected_sources) failure = 'browser_sources';
    else if (!result.composer_idle || result.previous_answer?.complete === false) failure = 'browser_ui';
    else if (fresh === 'clear_history' && !clear?.()) failure = 'browser_history_protected';
    return { fresh: failure ? null : fresh, failure, source_identity: result.source_identity };
}
