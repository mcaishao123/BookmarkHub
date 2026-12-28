import { Setting } from './setting'
import { http } from './http'
class BookmarkService {
    async get() {
        let setting = await Setting.build();
        let resp = await http.get(`gists/${setting.gistID}`).json() as any
        if (resp?.files) {
            let filenames = Object.keys(resp.files);
            if (filenames.indexOf(setting.gistFileName) !== -1) {
                let gistFile = resp.files[setting.gistFileName]
                if (gistFile.truncated) {
                    const txt = http.get(gistFile.raw_url, {prefixUrl: ''}).text();
                    return txt;
                } else {
                    return gistFile.content
                }
            }
        }
        return null;
    }
    async getAllGist() {
        return http.get('gists').json();
    }
    async update(data: any) {
        let setting = await Setting.build();
        return http.patch(`gists/${setting.gistID}`, { json: data }).json();
    }
    async getCommits() {
        let setting = await Setting.build();
        return http.get(`gists/${setting.gistID}/commits`, { searchParams: { per_page: 100 } }).json() as Promise<any[]>;
    }
    async getRevision(version: string) {
        let setting = await Setting.build();
        let resp = await http.get(`gists/${setting.gistID}/${version}`).json() as any;
        if (resp?.files) {
            let filenames = Object.keys(resp.files);
            if (filenames.indexOf(setting.gistFileName) !== -1) {
                let gistFile = resp.files[setting.gistFileName];
                if (gistFile.truncated) {
                    return http.get(gistFile.raw_url, { prefixUrl: '' }).text();
                } else {
                    return gistFile.content;
                }
            }
        }
        return null;
    }
}

export default new BookmarkService()