import { useState, type ReactNode } from 'react';
import {
  Badge,
  ButtonRow,
  Dialog,
  Divider,
  IconButton,
  Island,
  IslandHeader,
  IslandToolbar,
  Kbd,
  LinkMark,
  List,
  ListItem,
  NoteInput,
  NumberInput,
  Row,
  Section,
  Slider,
  Spacer,
  Tab,
  TabBar,
  Tag,
  ToggleButton,
  TrackChip,
  ValueField,
  type Tone,
} from './kit';
import { CloseIcon } from './icons';
import { cssVarName, palette, TRACK_COLORS, type PaletteName } from './palette';

/**
 * A live sample of every named colour and component, so a request can point at one by name. What
 * each is for, and the rules for using them, are in docs/style-guide.md.
 */

const GROUPS: { title: string; names: PaletteName[] }[] = [
  { title: 'Surfaces', names: ['ground', 'sunken', 'inset', 'surface', 'raised', 'control', 'hover', 'selected'] },
  { title: 'Lines', names: ['border', 'divider', 'dividerStrong'] },
  { title: 'Text', names: ['text', 'textMuted', 'textFaint', 'onAccent'] },
  {
    title: 'Accents',
    names: ['primary', 'primarySoft', 'secondary', 'secondarySoft', 'success', 'successBright', 'successSoft', 'warning', 'warningSoft', 'danger', 'dangerText', 'dangerSoft'],
  },
];

const TONES: Tone[] = ['neutral', 'primary', 'secondary', 'success', 'warning', 'danger'];

export function StyleGuide({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Style guide" onClose={onClose} wide>
      <div className="style-guide">
        <h2>Colours</h2>
        {GROUPS.map((g) => (
          <div key={g.title} className="guide-swatches">
            <h3 className="section-title">{g.title}</h3>
            {g.names.map((name) => (
              <Swatch key={name} name={name} css={cssVarName(name)} value={palette[name]} />
            ))}
          </div>
        ))}
        <div className="guide-swatches">
          <h3 className="section-title">Tracks</h3>
          {TRACK_COLORS.map((c, i) => (
            <Swatch key={c} name={`track ${i + 1}`} css={`--track-${i + 1}`} value={c} />
          ))}
        </div>

        <h2>Components</h2>
        <div className="guide-components">
          <Sample name="Island · IslandHeader">
            <Island header={<IslandHeader title="Devices" />}>
              <div className="pad dim">Island body</div>
            </Island>
          </Sample>
          <Sample name="IslandToolbar · Divider · Spacer">
            <div className="island">
              <IslandToolbar>
                <button>Remove</button>
                <Divider />
                <button>Loop here</button>
                <Spacer />
                <span className="dim">7 sections</span>
              </IslandToolbar>
            </div>
          </Sample>
          <Sample name="TabBar · Tab">
            <TabsSample />
          </Sample>
          <Sample name="Section · Row">
            <Section title="Envelope">
              <Row label="Attack">
                <Slider value={12} min={0} max={15} onChange={() => {}} />
              </Row>
              <Row label="Name">
                <input defaultValue="Motor bass" />
              </Row>
            </Section>
          </Sample>
          <Sample name="List · ListItem">
            <ListSample />
          </Sample>
          <Sample name="Button · ToggleButton · IconButton · ButtonRow">
            <ButtonRow>
              <button>Button</button>
              <button disabled>Disabled</button>
              <button className="danger">Danger</button>
            </ButtonRow>
            <ButtonRow>
              <ToggleButton pressed={false}>Off</ToggleButton>
              <ToggleButton pressed>On</ToggleButton>
              <ToggleButton pressed tone="danger">
                ● Edit
              </ToggleButton>
              <IconButton label="Close">
                <CloseIcon />
              </IconButton>
            </ButtonRow>
          </Sample>
          <Sample name="ValueField · NumberInput · NoteInput">
            <div className="guide-inline">
              <ValueField label="BPM">
                <NumberInput value={132} min={32} max={300} onChange={() => {}} width={56} />
              </ValueField>
              <ValueField label="V" highlight>
                <NumberInput value={88} min={0} max={127} onChange={() => {}} width={44} />
              </ValueField>
              <NoteInput value={60} onChange={() => {}} />
            </div>
          </Sample>
          <Sample name="Badge">
            <div className="guide-inline">
              {TONES.map((t) => (
                <Badge key={t} tone={t}>
                  {t}
                </Badge>
              ))}
            </div>
          </Sample>
          <Sample name="Tag">
            <div className="guide-inline">
              {TONES.map((t) => (
                <Tag key={t} tone={t}>
                  {t.toUpperCase()}
                </Tag>
              ))}
            </div>
          </Sample>
          <Sample name="TrackChip · LinkMark · Kbd">
            <div className="guide-inline">
              <TrackChip index={2} />
              <TrackChip index={3} size="sm" />
              <LinkMark count={4} />
              <Kbd>Ctrl+K</Kbd>
            </div>
          </Sample>
        </div>
      </div>
    </Dialog>
  );
}

function Swatch({ name, css, value }: { name: string; css: string; value: string }) {
  return (
    <div className="swatch">
      <span className="swatch-color" style={{ background: value }} />
      <span className="swatch-name">{name}</span>
      <code className="dim">{css}</code>
      <code className="dim">{value}</code>
    </div>
  );
}

function Sample({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="guide-sample">
      <code className="guide-sample-name">{name}</code>
      <div className="guide-sample-body">{children}</div>
    </div>
  );
}

function TabsSample() {
  const [tab, setTab] = useState(0);
  return (
    <TabBar label="Sample tabs">
      {['Piano roll', 'Voices', 'Diagnostics'].map((t, i) => (
        <Tab key={t} active={tab === i} onClick={() => setTab(i)}>
          {t}
          {i === 2 && <Badge tone="warning">2</Badge>}
        </Tab>
      ))}
    </TabBar>
  );
}

function ListSample() {
  const [sel, setSel] = useState(1);
  return (
    <List label="Sample list">
      {['Drums', 'Motor bass', 'Strings'].map((d, i) => (
        <ListItem key={d} active={sel === i} onClick={() => setSel(i)}>
          {d} <span className="dim right">poly</span>
        </ListItem>
      ))}
    </List>
  );
}
