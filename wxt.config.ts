import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  extensionApi: 'chrome',
  srcDir: 'src',
  outDir: 'dist',
  modules: ['@wxt-dev/module-react', '@wxt-dev/auto-icons'],
  manifest: {
    name: "__MSG_extensionName__",
    description: "__MSG_extensionDescription__",
    default_locale: 'en',
    key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAjm70meprYK8fNF1b7p5cWGWSJfkkZWsgkeT1ILNqw/zI2uksxxXfxHBTpLQRa2ooa6Ye8d0+1oLaxdA8mgLTIHwkwPtfh4Dh7ZU74r5C0in4pUjvLAzdwA4iG4JOTz+wMGZM7nFSjBn9p0l072bHTLz/MTPlKIH7KJ3ffzjw3Xukk2ZjWwLCbRDOnnBLVqR42RKYfqtEPwBi2QYDB331jo/2sNalz71cVzBIp1IshTyhVi7WfV6TTroQU7Pvi484cEhbSkUqVZeWEi+XAPuMOEt+Ax7hBPbV8exFKYr4rCgMTdGKvEcFZZp5uKxjl+JEE9CTXjrnxZw5mnpkk8V7NQIDAQAB',
    permissions: ['storage', 'bookmarks', 'notifications', 'alarms'],
    host_permissions: ["https://*.github.com/", "https://*.githubusercontent.com/"],
    optional_host_permissions: [
      "*://*/*",
    ]
  }
});
