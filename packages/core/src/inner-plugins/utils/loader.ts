import { omit } from '@rsdoctor/shared/collection';
import path from 'path';
import { logger } from '@/logger';
import { Loader } from '@rsdoctor/shared/common-browser';
import { Time } from '@rsdoctor/shared/common-browser';
import { SDK, Plugin } from '@rsdoctor/shared/types';
import { DevToolError } from '@/error';
import { getSDK } from './sdk';
import { checkCirclePath } from './circleDetect';
import { ProxyLoaderInternalOptions, ProxyLoaderOptions } from '../../types';
import { Utils as BuildUtils } from '@/build-utils/build';
import { isESMLoader, parseQuery } from '@/build-utils/build/utils';
import { Fetch, Lodash } from '@rsdoctor/shared/common-browser';

export function getInternalLoaderOptions(
  loaderContext: Plugin.LoaderContext<ProxyLoaderOptions>,
): ProxyLoaderInternalOptions {
  const options = loaderContext.getOptions();

  return options[Loader.LoaderInternalPropertyName];
}

export function getLoaderOptionsWithoutInternalKeys(
  loaderContext: Plugin.LoaderContext<ProxyLoaderOptions>,
): Record<string, any> {
  const options = loaderContext.getOptions();
  const circlePaths: string[][] = [];
  const loaderOptions = omit(options, [
    Loader.LoaderInternalPropertyName,
  ]) as Record<string, any>;

  checkCirclePath(loaderOptions, [], circlePaths, 0);

  if (circlePaths.length > 0) {
    circlePaths.forEach((_path) => {
      if (_path?.length > 0 && loaderOptions[_path[0]] !== '[Circular]') {
        loaderOptions[_path[0]] = '[Circular]';
      }
    });
  }

  return loaderOptions;
}

export function getOriginLoaderModule(
  loaderContext: Plugin.LoaderContext<ProxyLoaderOptions>,
): ReturnType<typeof BuildUtils.loadLoaderModule> {
  const { loader, cwd } = getInternalLoaderOptions(loaderContext);
  return BuildUtils.loadLoaderModule(loader, cwd);
}

export function shouldSkipLoader(
  loaderContext: Plugin.LoaderContext<ProxyLoaderOptions>,
) {
  const { skipLoaders, cwd, loader } =
    getInternalLoaderOptions(loaderContext) || {};

  if (!loader) return true;

  if (Array.isArray(skipLoaders) && skipLoaders.length) {
    if (skipLoaders.includes(loader)) return true;

    const loaderName = BuildUtils.extractLoaderName(loader, cwd);

    if (skipLoaders.includes(loaderName)) return true;
  }

  return false;
}

export type LoaderResolver = ReturnType<
  Plugin.BaseCompiler['resolverFactory']['get']
>;

export function hasParallelLoader(rules: unknown): boolean {
  if (!Array.isArray(rules)) return false;
  return rules.some((rule) => {
    if (!rule || typeof rule !== 'object') return false;
    const { parallel, use, loaders, rules, oneOf } = rule as Record<
      string,
      unknown
    >;
    if (parallel || typeof use === 'function') return true;
    return (
      hasParallelLoader(Array.isArray(use) ? use : [use]) ||
      hasParallelLoader(loaders) ||
      hasParallelLoader(rules) ||
      hasParallelLoader(oneOf)
    );
  });
}

export function interceptLoader<T extends Plugin.BuildRuleSetRule>(
  rules: T[],
  loaderPath: string,
  {
    server,
    ...options
  }: Omit<ProxyLoaderInternalOptions, 'loader' | 'hasOptions' | 'host'> & {
    server: Pick<SDK.RsdoctorServerInstance, 'origin'>;
  },
  loaderResolver: LoaderResolver,
  cwd = process.cwd(),
): T[] {
  const resolve = (target: string) => {
    try {
      const result = loaderResolver.resolveSync({}, cwd, target);

      if (result) {
        return result;
      }
    } catch {
      // ..
    }

    return target;
  };

  return BuildUtils.mapEachRules(rules, (rule) => {
    if (
      rule.loader?.startsWith('builtin:') ||
      rule.loader?.endsWith('.mjs') ||
      isESMLoader(rule)
    ) {
      return rule;
    }
    const opts: ProxyLoaderOptions = {
      ...('options' in rule
        ? typeof rule.options === 'string'
          ? JSON.parse(rule.options)
          : rule.options
        : {}),
    };
    // In the childCompiler of mini-css-extract-plugin, the options[Loader.LoaderInternalPropertyName] of proxy-loader is set to proxy-loader, ultimately causing errors in the compilation of less files.
    opts[Loader.LoaderInternalPropertyName] =
      rule.loader &&
      // compatible with proxy.cjs and proxy.js
      /proxy\.(js|cjs)/.test(rule.loader) &&
      'options' in rule &&
      typeof rule.options === 'object'
        ? rule.options[Loader.LoaderInternalPropertyName]
        : {
            ...options,
            get host() {
              return server.origin;
            },
            hasOptions: 'options' in rule && Boolean(rule.options),
            loader: 'loader' in rule ? resolve(rule.loader!) : '',
          };

    return {
      ...rule,
      loader: loaderPath,
      options: opts,
    } as unknown as T;
  });
}

export async function reportLoader(
  ctx: Plugin.LoaderContext<ProxyLoaderOptions>,
  start: number,
  startHRTime: [number, number],
  isPitch: boolean,
  sync: boolean,
  code: string,
  err: Error | null | undefined,
  res: string | Buffer | null,
  sourceMap?: Plugin.SourceMapInput,
) {
  const end = Time.getCurrentTimestamp(start, startHRTime);
  const { loader, host } = getInternalLoaderOptions(ctx);
  const loaderData: SDK.LoaderData = [
    {
      resource: {
        path: ctx._module?.layer
          ? `${ctx.resourcePath}[${ctx._module.layer}]`
          : ctx.resourcePath,
        query: parseQuery(ctx.resourceQuery || '?'),
        queryRaw: ctx.resourceQuery,
        ext: path.extname(ctx.resourcePath).slice(1),
        ...(ctx._module?.layer ? { layer: ctx._module.layer } : {}),
      },
      loaders: [
        {
          loader: BuildUtils.extractLoaderName(loader),
          loaderIndex: ctx.loaderIndex,
          path: loader,
          input: code,
          result:
            typeof res === 'string' || Buffer.isBuffer(res)
              ? res.toString()
              : res,
          startAt: start,
          endAt: end,
          options: getLoaderOptionsWithoutInternalKeys(ctx),
          isPitch,
          sync,
          errors: err
            ? [
                new DevToolError(code, err.message, {
                  controller: { noStack: false, noColor: true },
                  stack: err.stack,
                }),
              ]
            : [],
          pid: process.pid,
          ppid: process.ppid,
        },
      ],
    },
  ];
  const data: Plugin.SourceMap = !sourceMap
    ? {}
    : Lodash.isString(sourceMap)
      ? JSON.parse(sourceMap)
      : sourceMap;
  const sourceMapData = {
    version: data.version ?? -1,
    sources: data.sources ?? [],
    names: data.names ?? [],
    sourceRoot: data.sourceRoot,
    sourcesContent: data.sourcesContent,
    mappings: data.mappings,
    file: loaderData[0].resource.path,
  };

  // sdk exists means in the same process
  const compilation = ctx._compilation as
    | {
        name?: string;
        compiler?: { compilerPath?: string };
      }
    | undefined;
  const sdk = getSDK(compilation?.compiler?.compilerPath || compilation?.name);

  if (sdk?.reportLoader) {
    sdk.reportLoader(loaderData);
    sdk.reportSourceMap(sourceMapData);
    return loaderData;
  }

  // fallback to request the url to report loader data
  await Promise.all([
    Fetch.postJSON(
      `${host}${SDK.ServerAPI.API.ReportLoader}`,
      loaderData,
      8888,
    ).catch((err: Error) => {
      logger.debug(`${err.message}`, '[RspackPlugin.ReportLoader][error]');
    }),
    Fetch.postJSON(
      `${host}${SDK.ServerAPI.API.ReportSourceMap}`,
      sourceMapData,
      8888,
    ).catch((err: Error) => {
      logger.debug(`${err.message}`, '[RspackPlugin.ReportSourceMap][error]');
    }),
  ]);

  return loaderData;
}
