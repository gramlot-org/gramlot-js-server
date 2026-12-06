import {Bag, createDecimal} from '@gramlot/gramlot/page';

/** Every call is counted on globalThis.gramlotTypedSentinel. A Decimal adds 0.1 and 0.2 to exactly 0.3. */
export class Logic {
    sum() {
        globalThis.gramlotTypedSentinel = (globalThis.gramlotTypedSentinel ?? 0) + 1;
        const bag = new Bag();
        bag.setItem('sum', createDecimal('0.1').plus(createDecimal('0.2')));
        return `${bag.getItem('sum')}`;
    }
}
