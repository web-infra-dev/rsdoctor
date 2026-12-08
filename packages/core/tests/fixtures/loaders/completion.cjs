module.exports = function (source) {
  const { completion } = this.getOptions();
  if (completion === 'callback') return this.callback(null, source);
  const done = this.async();
  setImmediate(done, null, source);
};
