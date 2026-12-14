export const environment = {
    production: true,
    apiBaseUrl: 'https://liparios.example.org',
    REFRESH_STATUS_THRESHOLD: 600000,   // 10min
    NO_AUTH_PATHS: [
        '/health'
    ]
};
