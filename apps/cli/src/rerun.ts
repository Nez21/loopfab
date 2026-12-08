const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

export const shellCommand = (args: readonly string[], protect: (argument: string) => string = (argument) => argument) =>
    args.some((argument) => controls.test(argument))
        ? undefined
        : args.map((argument) => "'" + protect(argument).replaceAll("'", "'\"'\"'") + "'").join(' ')

export const insertFlags = (args: readonly string[], ...flags: readonly string[]) => {
    const separator = args.indexOf('--')
    const position = separator === -1 ? args.length : separator

    return [...args.slice(0, position), ...flags, ...args.slice(position)]
}

export const withAnswersPlaceholder = (args: readonly string[]) => {
    const separator = args.indexOf('--')
    const flags = separator === -1 ? args : args.slice(0, separator)
    const position = flags.findIndex((argument) => argument === '--answers' || argument.startsWith('--answers='))

    if (position === -1) {
        return insertFlags(args, '--answers', '<file>')
    }

    const hasSeparateValue = args[position] === '--answers'

    return [...args.slice(0, position), '--answers', '<file>', ...args.slice(position + (hasSeparateValue ? 2 : 1))]
}
