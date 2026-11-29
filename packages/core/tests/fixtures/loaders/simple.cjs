const { isMainThread } = require('node:worker_threads');

module.exports = function (source) {
  if (isMainThread) throw new Error('Expected the loader to run in a worker');
  const { completion } = this.getOptions();
  if (completion === 'callback') return this.callback(null, source);
  if (completion === 'async') {
    const done = this.async();
    setImmediate(done, null, source);
    return;
  }
  return source;
};
