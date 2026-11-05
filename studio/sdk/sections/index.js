// One line per section. Add a file beside these and register it here.
//
// Section shape:
//   id, title, lede, short (nav and dock label), hero (the page's h1 section)
//   defaults -> state keys this section introduces (the page's defaults are theirs)
//   create(state) -> createBlub options this section owns; always shown in its code
//   apply(state, previous, changed) -> call descriptor(s) when its own state changes
//   controls(state, { call, getState }) -> specs for studio/sdk/controls.js;
//     an 'action' spec's run(value, { call, getState }) uses call({ method, args,
//     display? }) for a one-shot call, and receives the SDK result
//   snippet(state, context) or snippets(state, context) -> live code
//   setup?({ el, slot, stage, store, blub, call }) -> called once for a custom widget;
//     use call() for any one-shot SDK call a reader should see, never blub.x()
import { hero } from './hero.js';
import { mount } from './mount.js';
import { dress } from './dress.js';
import { light } from './light.js';
import { smooth } from './smooth.js';
import { act } from './act.js';
import { look } from './look.js';
import { moments } from './moments.js';
import { drive } from './drive.js';
import { clock } from './clock.js';
import { listen } from './listen.js';
import { yours } from './yours.js';

export const SECTIONS = [hero, mount, dress, light, smooth, act, look, moments, drive, clock, listen, yours];
