import {senderStyle, isOwnMessage} from '../../tickets/chat/domain/senderPresentation.js';
﻿import React, { useRef } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import InquiryDrawerShell from './InquiryDrawerShell.jsx';
import useDialogFocus from '../../../components/common/useDialogFocus.js';

const InternalChatDrawer = ({
    open,
    onClose,
    messages,
    currentUserId,
    draft,
    setDraft,
    onSend
}) => {
    const dialogRef = useRef(null);
    const handleKeyDown = useDialogFocus({ dialogRef, open, onClose });
    return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal={open ? 'true' : undefined} aria-hidden={!open} aria-label="צ׳אט פנימי ולוג" onKeyDown={handleKeyDown}>
    <InquiryDrawerShell
        open={open}
        onClose={onClose}
        title="צ׳אט פנימי ולוג"
        subtitle="גלוי לצוות בלבד"
        icon="chat"
        widthClass="w-[360px] max-w-[min(420px,calc(100vw-2.5rem))] [@media(max-height:500px)]:!top-2 [@media(max-height:500px)]:!bottom-2"
        bodyClassName="overflow-y-auto"
        footer={(
            <>
                <textarea
                    aria-label="כתיבת הודעה פנימית"
                    dir="auto"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    className="inquiry-input-surface h-20 min-h-10 max-h-[min(10rem,20vh)] w-full resize-y rounded-xl px-3 py-2 text-right text-xs font-semibold leading-5 outline-none focus:border-blue-500"
                    placeholder="כתוב הודעה פנימית..."
                />
                <div className="mt-2 flex items-center justify-end">
                    <button type="button" onClick={onSend} className="inline-flex h-9 items-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-black text-white">
                        שלח
                        <Icon name="send" className="h-4 w-4 -rotate-90" />
                    </button>
                </div>
            </>
        )}
    >
        <div className="m-3 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-primary-soft)] px-3 py-2 text-right text-xs font-bold leading-5 text-[var(--color-primary)]">
            הצ׳אט פנימי בלבד ואינו נשלח ללקוח.
        </div>

        <div className="space-y-3 bg-[var(--color-surface-muted)]/70 px-3 py-3">
            {messages.map((message, index) => (
                <div key={message.id} dir="ltr" className="flex w-full data-[grouped=true]:!mt-1" style={{justifyContent:isOwnMessage(message.authorId,currentUserId)?'flex-start':'flex-end'}} data-own-message={isOwnMessage(message.authorId,currentUserId)} data-grouped={Boolean(message.authorId && index > 0 && messages[index-1].authorId === message.authorId && new Date(message.createdAt)-new Date(messages[index-1].createdAt)<300000)}><div dir="rtl" style={senderStyle(message.authorId,isOwnMessage(message.authorId,currentUserId))} className="inquiry-panel min-w-0 max-w-[86%] rounded-2xl p-3 text-right shadow-sm">
                    <div className="flex items-center justify-between text-[11px] font-bold inquiry-muted-text">
                        <span>{message.time}</span>
                        <span className="inquiry-primary-text">{message.author}</span>
                    </div>
                    <p dir="auto" className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-xs font-semibold leading-5 inquiry-secondary-text">{message.text}</p>
                </div></div>
            ))}
        </div>
    </InquiryDrawerShell>
    </div>
    );
};

export default InternalChatDrawer;
