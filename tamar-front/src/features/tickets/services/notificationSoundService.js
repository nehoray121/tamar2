export const closeSoundOptions = [
    { value: 'off', label: 'כבוי' },
    { value: 'soft', label: 'עדין' },
    { value: 'bell', label: 'פעמון' },
    { value: 'alert', label: 'התראה' }
];

const patterns = {
    soft: [{ frequency: 660, duration: 0.08, gain: 0.045 }, { frequency: 880, duration: 0.11, gain: 0.035 }],
    bell: [{ frequency: 740, duration: 0.12, gain: 0.055 }, { frequency: 988, duration: 0.16, gain: 0.04 }],
    alert: [{ frequency: 520, duration: 0.09, gain: 0.05 }, { frequency: 780, duration: 0.09, gain: 0.05 }, { frequency: 1040, duration: 0.12, gain: 0.04 }]
};

let sharedContext;

// Called synchronously from the preview/submit gesture, before any HTTP await.
// A suspended tab needs another user gesture; never queue sounds on reconnect.
async function prepare(soundKey) {
    if (!Object.hasOwn(patterns, soundKey) || typeof window === 'undefined') return null;
    try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return null;
        if (!sharedContext || sharedContext.state === 'closed') sharedContext = new AudioContext();
        const context = sharedContext;
        if (context.state !== 'running') {
            if (window.navigator?.userActivation?.isActive === false) return null;
            await context.resume();
        }
        return context.state === 'running' ? context : null;
    } catch {
        return null;
    }
}

async function play(soundKey, prepared = prepare(soundKey)) {
    if (!Object.hasOwn(patterns, soundKey)) return false;
    const requestedAt = performance.now();
    try {
        const context = await prepared;
        if (context?.state !== 'running' || performance.now() - requestedAt > 1000) return false;
        let startAt = context.currentTime;
        for (const note of patterns[soundKey]) {
            const oscillator = context.createOscillator();
            const gain = context.createGain();

            oscillator.type = 'sine';
            oscillator.frequency.setValueAtTime(note.frequency, startAt);
            gain.gain.setValueAtTime(0.0001, startAt);
            gain.gain.exponentialRampToValueAtTime(note.gain, startAt + 0.012);
            gain.gain.exponentialRampToValueAtTime(0.0001, startAt + note.duration);

            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
            oscillator.start(startAt);
            oscillator.stop(startAt + note.duration + 0.02);
            startAt += note.duration + 0.035;
        }
        return true;
    } catch {
        return false;
    }
}

export const notificationSoundService = { prepare, play };
