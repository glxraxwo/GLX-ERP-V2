import { useEffect, useState } from 'react';
import { formatMinutesHM, parseDurationToMinutes } from '../../utils/timeFormat';

/**
 * Text box for a length of time in real hours and minutes.
 * Shows "8:30" and accepts "8:30", "8h 30m", "8.30" (8 hours 30 minutes) or "8".
 * Reports the value back as whole MINUTES via onChangeMinutes.
 */
export default function DurationInput({ minutes, onChangeMinutes, className = '', placeholder = 'h:mm', ...rest }) {
    const [text, setText] = useState(formatMinutesHM(minutes, 'clock'));

    useEffect(() => {
        setText(formatMinutesHM(minutes, 'clock'));
    }, [minutes]);

    const commit = () => {
        const mins = parseDurationToMinutes(text);
        if (mins === null) {
            setText(formatMinutesHM(minutes, 'clock'));
            return;
        }
        setText(formatMinutesHM(mins, 'clock'));
        if (mins !== minutes) onChangeMinutes(mins);
    };

    return (
        <input
            type="text"
            inputMode="numeric"
            placeholder={placeholder}
            title="Hours and minutes, e.g. 8:30"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
            className={className}
            {...rest}
        />
    );
}
