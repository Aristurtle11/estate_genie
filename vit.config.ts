import { defibeConfig } from 'vite'

export default defibeConfig({
    build: {
        rollupOptions: {
            input: {
                background: 'src/background/service_worker.ts',
                content: 'src/content/content_script.ts',
                popup: 'src/popup/index.html',
                options: 'src/options/index.html',
                extractor: 'src/content/extractor.ts',
                ui: 'src/content/ui.ts',
                formatter: 'src/background/formatter.ts',
                translator: 'src/background/translator.ts',
                wechat_service: 'src/background/wechat_service.ts',
                state: 'src/background/state.ts',
                storage: 'src/background/storage.ts',
                settings: 'src/shared/settings.ts',
                text: 'src/shared/text.ts'
            },
            output: {
                entryFileNames: '[name].js',
                chunkFileNames: '',
                assetFileNames: ''
            },
        },
    },
});