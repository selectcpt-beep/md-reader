// 渲染进程 vendor 全局声明（外部 script 标签加载，不在 tsc 程序内）
// v2 模块全局（Utils/Icons/toast/storage/markdownParser/toc/glossary/skillParser/cmdPalette/ui/fileManager/CONFIG）
// 由 tsc 从 src/renderer 下的 .js/.ts 脚本文件推断，无需在此声明。

declare const marked: any;
declare const DOMPurify: any;
declare const hljs: any;
declare const jsyaml: any;
