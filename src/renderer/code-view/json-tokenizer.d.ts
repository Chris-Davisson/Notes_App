// Monaco ships its standalone JSON tokenizer without a declaration.
declare module 'monaco-editor/languages/features/json/tokenization' {
  export function createTokenizationSupport(allowComments: boolean): import('monaco-editor/editor/editor.api').languages.TokensProvider;
}
