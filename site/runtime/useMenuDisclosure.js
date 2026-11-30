import { useEffect, useRef } from 'react';

export default function useMenuDisclosure(enabled) {
    const mobile = useRef(null);
    const toggle = useRef(null);

    useEffect(() => {
        if (!enabled) return undefined;
        const details = mobile.current;
        function dismissOutside(event) {
            if (details.open && !details.contains(event.target)) details.open = false;
        }
        function dismissOnEscape(event) {
            if (event.key !== 'Escape' || !details.open || event.defaultPrevented || !toggle.current.getClientRects().length) return;
            details.open = false;
            if (details.contains(document.activeElement)) {
                event.preventDefault();
                toggle.current.focus();
            }
        }
        document.addEventListener('pointerdown', dismissOutside);
        document.addEventListener('keydown', dismissOnEscape);
        return () => {
            document.removeEventListener('pointerdown', dismissOutside);
            document.removeEventListener('keydown', dismissOnEscape);
        };
    }, [enabled]);

    function onLinkClick(event) {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (mobile.current.contains(document.activeElement)) toggle.current.focus({ preventScroll: true });
        mobile.current.open = false;
    }

    return { mobile, toggle, onLinkClick };
}
