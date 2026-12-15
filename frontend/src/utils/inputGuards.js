// Stops the mouse from changing things on its own.
//
// In browsers, turning the mouse wheel over a number box that has the cursor in it
// changes its value (quantity, price, discount...). Users scrolling down an invoice
// saw numbers change by themselves. Here the wheel always scrolls the page instead:
// the number box loses focus, so its value stays as typed.
document.addEventListener(
  'wheel',
  (e) => {
    const el = document.activeElement;
    if (el && el.tagName === 'INPUT' && el.type === 'number' && (e.target === el || el.contains(e.target))) {
      el.blur();
    }
  },
  { passive: true, capture: true }
);
