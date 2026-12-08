const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

export const shellCommand = (args: readonly string[], protect: (argument: string) => string = (argument) => argument) =>
    args.some((argument) => controls.test(argument))
        ? undefined
        : args.map((argument) => "'" + protect(argument).replaceAll("'", "'\"'\"'") + "'").join(' ')
