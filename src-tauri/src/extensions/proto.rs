//! Minimal Protobuf wire decoder for Mihon's `NetworkExtensionStore` (`index.pb`).
//! Matches `_ref/mihon/data/src/main/java/mihon/data/extension/model/NetworkExtensionStore.kt`.

use crate::error::{AppError, AppResult};

#[derive(Default, Debug, Clone)]
pub struct ProtoContact {
    pub website: String,
    pub discord: Option<String>,
}

#[derive(Default, Debug, Clone)]
pub struct ProtoResources {
    pub apk_url: String,
    pub icon_url: String,
}

#[derive(Default, Debug, Clone)]
pub struct ProtoSource {
    pub id: i64,
    pub name: String,
    pub language: String,
    pub home_url: String,
}

#[derive(Default, Debug, Clone)]
pub struct ProtoExtension {
    pub name: String,
    pub package_name: String,
    pub resources: ProtoResources,
    pub extension_lib: String,
    pub version_code: i64,
    pub version_name: String,
    pub content_warning: i32,
    pub sources: Vec<ProtoSource>,
}

#[derive(Default, Debug, Clone)]
pub struct ProtoExtensionList {
    pub extensions: Vec<ProtoExtension>,
}

#[derive(Default, Debug, Clone)]
pub struct ProtoStore {
    pub name: String,
    pub badge_label: String,
    pub signing_key: String,
    pub contact: ProtoContact,
    pub icon_url: Option<String>,
    pub extension_list: Option<ProtoExtensionList>,
    pub extension_list_url: Option<String>,
}

struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    fn eof(&self) -> bool {
        self.pos >= self.buf.len()
    }

    fn read_varint(&mut self) -> AppResult<u64> {
        let mut out: u64 = 0;
        let mut shift = 0u32;
        loop {
            if self.pos >= self.buf.len() {
                return Err(AppError::InvalidInput("truncated protobuf varint".into()));
            }
            let b = self.buf[self.pos];
            self.pos += 1;
            out |= ((b & 0x7F) as u64) << shift;
            if b & 0x80 == 0 {
                return Ok(out);
            }
            shift += 7;
            if shift >= 64 {
                return Err(AppError::InvalidInput("protobuf varint overflow".into()));
            }
        }
    }

    fn read_bytes(&mut self) -> AppResult<&'a [u8]> {
        let len = self.read_varint()? as usize;
        let end = self
            .pos
            .checked_add(len)
            .ok_or_else(|| AppError::InvalidInput("protobuf length overflow".into()))?;
        if end > self.buf.len() {
            return Err(AppError::InvalidInput("truncated protobuf bytes".into()));
        }
        let slice = &self.buf[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    fn read_string(&mut self) -> AppResult<String> {
        let bytes = self.read_bytes()?;
        String::from_utf8(bytes.to_vec())
            .map_err(|_| AppError::InvalidInput("invalid UTF-8 in protobuf string".into()))
    }

    fn skip(&mut self, wire_type: u64) -> AppResult<()> {
        match wire_type {
            0 => {
                self.read_varint()?;
            }
            1 => {
                if self.pos + 8 > self.buf.len() {
                    return Err(AppError::InvalidInput("truncated protobuf 64-bit field".into()));
                }
                self.pos += 8;
            }
            2 => {
                self.read_bytes()?;
            }
            5 => {
                if self.pos + 4 > self.buf.len() {
                    return Err(AppError::InvalidInput("truncated protobuf 32-bit field".into()));
                }
                self.pos += 4;
            }
            _ => {
                return Err(AppError::InvalidInput(format!(
                    "unsupported protobuf wire type {wire_type}"
                )));
            }
        }
        Ok(())
    }
}

fn decode_contact(data: &[u8]) -> AppResult<ProtoContact> {
    let mut r = Reader::new(data);
    let mut out = ProtoContact::default();
    while !r.eof() {
        let tag = r.read_varint()?;
        let (field, wt) = (tag >> 3, tag & 7);
        match (field, wt) {
            (1, 2) => out.website = r.read_string()?,
            (2, 2) => out.discord = Some(r.read_string()?),
            _ => r.skip(wt)?,
        }
    }
    Ok(out)
}

fn decode_resources(data: &[u8]) -> AppResult<ProtoResources> {
    let mut r = Reader::new(data);
    let mut out = ProtoResources::default();
    while !r.eof() {
        let tag = r.read_varint()?;
        let (field, wt) = (tag >> 3, tag & 7);
        match (field, wt) {
            (1, 2) => out.apk_url = r.read_string()?,
            (2, 2) => out.icon_url = r.read_string()?,
            _ => r.skip(wt)?,
        }
    }
    Ok(out)
}

fn decode_source(data: &[u8]) -> AppResult<ProtoSource> {
    let mut r = Reader::new(data);
    let mut out = ProtoSource::default();
    while !r.eof() {
        let tag = r.read_varint()?;
        let (field, wt) = (tag >> 3, tag & 7);
        match (field, wt) {
            (1, 0) => out.id = r.read_varint()? as i64,
            (2, 2) => out.name = r.read_string()?,
            (3, 2) => out.language = r.read_string()?,
            (4, 2) => out.home_url = r.read_string()?,
            _ => r.skip(wt)?,
        }
    }
    Ok(out)
}

fn decode_extension(data: &[u8]) -> AppResult<ProtoExtension> {
    let mut r = Reader::new(data);
    let mut out = ProtoExtension::default();
    while !r.eof() {
        let tag = r.read_varint()?;
        let (field, wt) = (tag >> 3, tag & 7);
        match (field, wt) {
            (1, 2) => out.name = r.read_string()?,
            (2, 2) => out.package_name = r.read_string()?,
            (3, 2) => out.resources = decode_resources(r.read_bytes()?)?,
            (4, 2) => out.extension_lib = r.read_string()?,
            (5, 0) => out.version_code = r.read_varint()? as i64,
            (6, 2) => out.version_name = r.read_string()?,
            (7, 0) => out.content_warning = r.read_varint()? as i32,
            (8, 2) => out.sources.push(decode_source(r.read_bytes()?)?),
            _ => r.skip(wt)?,
        }
    }
    Ok(out)
}

pub fn decode_extension_list(data: &[u8]) -> AppResult<ProtoExtensionList> {
    let mut r = Reader::new(data);
    let mut out = ProtoExtensionList::default();
    while !r.eof() {
        let tag = r.read_varint()?;
        let (field, wt) = (tag >> 3, tag & 7);
        match (field, wt) {
            (1, 2) => out.extensions.push(decode_extension(r.read_bytes()?)?),
            _ => r.skip(wt)?,
        }
    }
    Ok(out)
}

pub fn decode_store(data: &[u8]) -> AppResult<ProtoStore> {
    let mut r = Reader::new(data);
    let mut out = ProtoStore::default();
    while !r.eof() {
        let tag = r.read_varint()?;
        let (field, wt) = (tag >> 3, tag & 7);
        match (field, wt) {
            (1, 2) => out.name = r.read_string()?,
            (2, 2) => out.badge_label = r.read_string()?,
            (3, 2) => out.signing_key = r.read_string()?,
            (4, 2) => out.contact = decode_contact(r.read_bytes()?)?,
            (5, 2) => out.icon_url = Some(r.read_string()?),
            (101, 2) => out.extension_list = Some(decode_extension_list(r.read_bytes()?)?),
            (102, 2) => out.extension_list_url = Some(r.read_string()?),
            _ => r.skip(wt)?,
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push_varint(buf: &mut Vec<u8>, mut v: u64) {
        loop {
            let b = (v & 0x7F) as u8;
            v >>= 7;
            if v == 0 {
                buf.push(b);
                break;
            }
            buf.push(b | 0x80);
        }
    }

    fn push_str(buf: &mut Vec<u8>, field: u64, s: &str) {
        push_varint(buf, (field << 3) | 2);
        push_varint(buf, s.len() as u64);
        buf.extend_from_slice(s.as_bytes());
    }

    fn push_msg(buf: &mut Vec<u8>, field: u64, sub: &[u8]) {
        push_varint(buf, (field << 3) | 2);
        push_varint(buf, sub.len() as u64);
        buf.extend_from_slice(sub);
    }

    #[test]
    fn decodes_network_extension_store() {
        let mut src = Vec::new();
        push_varint(&mut src, (1 << 3) | 0);
        push_varint(&mut src, 42);
        push_str(&mut src, 2, "MangaDex");
        push_str(&mut src, 3, "en");
        push_str(&mut src, 4, "https://mangadex.org");

        let mut res = Vec::new();
        push_str(&mut res, 1, "https://example.com/apk/md.apk");
        push_str(&mut res, 2, "https://example.com/icon/md.png");

        let mut ext = Vec::new();
        push_str(&mut ext, 1, "MangaDex");
        push_str(&mut ext, 2, "eu.kanade.tachiyomi.extension.all.mangadex");
        push_msg(&mut ext, 3, &res);
        push_str(&mut ext, 4, "1.4");
        push_varint(&mut ext, (5 << 3) | 0);
        push_varint(&mut ext, 99);
        push_str(&mut ext, 6, "1.4.99");
        push_varint(&mut ext, (7 << 3) | 0);
        push_varint(&mut ext, 1);
        push_msg(&mut ext, 8, &src);

        let mut list = Vec::new();
        push_msg(&mut list, 1, &ext);

        let mut contact = Vec::new();
        push_str(&mut contact, 1, "https://keiyoushi.github.io");
        push_str(&mut contact, 2, "https://discord.gg/example");

        let mut store = Vec::new();
        push_str(&mut store, 1, "Keiyoushi");
        push_str(&mut store, 2, "Keiyoushi");
        push_str(&mut store, 3, "abc123");
        push_msg(&mut store, 4, &contact);
        push_msg(&mut store, 101, &list);

        let decoded = decode_store(&store).unwrap();
        assert_eq!(decoded.name, "Keiyoushi");
        assert_eq!(decoded.contact.discord.as_deref(), Some("https://discord.gg/example"));
        let exts = decoded.extension_list.unwrap().extensions;
        assert_eq!(exts.len(), 1);
        assert_eq!(exts[0].package_name, "eu.kanade.tachiyomi.extension.all.mangadex");
        assert_eq!(exts[0].version_code, 99);
        assert_eq!(exts[0].sources[0].id, 42);
    }
}

