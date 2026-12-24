// A frame without an origin has no storage: reading these throws. Libraries ask for them while they load, so they
// find storage that lasts as long as the frame. What a plugin wants to keep goes through its state records.
(function () {
  function memory() {
    var values = new Map();
    return {
      get length() { return values.size; },
      clear: function () { values.clear(); },
      getItem: function (key) { return values.has(String(key)) ? values.get(String(key)) : null; },
      key: function (index) { return Array.from(values.keys())[index] || null; },
      removeItem: function (key) { values.delete(String(key)); },
      setItem: function (key, value) { values.set(String(key), String(value)); },
    };
  }
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    Object.defineProperty(window, name, { configurable: true, value: memory() });
  });
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });
})();
