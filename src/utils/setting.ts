import { Options } from 'webext-options-sync';
import optionsStorage from './optionsStorage'
export class SettingBase implements Options {
    constructor() { }
    [key: string]: string | number | boolean;
    githubToken: string = '';
    gistID: string = '';
    gistFileName: string = 'BookmarkHub';
    enableNotify: boolean = true;
    githubURL: string = 'https://api.github.com';
    autoSync: boolean = false;
    autoSyncInterval: number = 180;
    syncOnChange: boolean = true;
    theme: string = 'system';
}
export class Setting extends SettingBase {
    private constructor() { super() }
    static async build() {
        let options = await optionsStorage.getAll() as Record<string, unknown>;
        let setting = new Setting();
        setting.gistID = options.gistID as string;
        setting.gistFileName = options.gistFileName as string;
        setting.githubToken = options.githubToken as string;
        setting.enableNotify = options.enableNotify as boolean;
        setting.autoSync = options.autoSync === true || options.autoSync === 'true';
        const interval = Number(options.autoSyncInterval);
        setting.autoSyncInterval = Number.isFinite(interval) && interval > 0 ? interval : 180;
        setting.syncOnChange = options.syncOnChange === true || options.syncOnChange === 'true';
        setting.theme = typeof options.theme === 'string' ? options.theme : 'system';
        return setting;
    }
}




// export class SettingBase {
//     constructor() { }
//     [key: string]: string | number | boolean;
//     githubToken: string = '';
//     gistID: string = '';
//     gistFileName: string = 'BookmarkHub';
//     enableNotify: boolean = true;
//     githubURL: string = 'https://api.github.com';
// }
// export class Setting extends SettingBase {
//     private constructor() { super() }
//     static async build() {
//         let options =new Setting();
//         let setting = new Setting();
//         setting.gistID = options.gistID;
//         setting.gistFileName = options.gistFileName;
//         setting.githubToken = options.githubToken;
//         setting.enableNotify = options.enableNotify;
//         return setting;
//     }
// }
