export default {
    extends: ['@commitlint/config-conventional'],
    rules: {
        'scope-enum': [0, 'never'],
        'scope-case': [0, 'never'],
        'scope-empty': [2, 'never'],
    },
}
