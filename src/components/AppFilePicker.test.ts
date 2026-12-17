// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import AppFilePicker from './AppFilePicker.vue';
describe('application file picker', () => {
  it('opens the hidden input from an ACE button and emits the file before resetting for reselection', async () => {
    const files: File[] = [];
    const view = mount(AppFilePicker, { props: { label: 'Capture file', description: 'Local PCAP', onChange: (e: Event) => files.push((e.target as HTMLInputElement).files![0]) } });
    const input = view.get('input'), click = vi.spyOn(input.element, 'click').mockImplementation(() => {});
    expect(input.attributes()).toMatchObject({ hidden: '', 'aria-label': 'Capture file' });
    await view.get('button').trigger('click'); expect(click).toHaveBeenCalledOnce();
    const file = new File(['pcap'], 'sample.pcap'); Object.defineProperty(input.element, 'files', { configurable: true, value: [file] });
    await input.trigger('change'); await input.trigger('change');
    expect(files).toEqual([file, file]); expect(view.get('[role=status]').text()).toBe('sample.pcap');
    await view.setProps({ disabled: true, fileName: '' });
    expect(view.get('button').attributes('disabled')).toBeDefined(); expect(view.get('[role=status]').text()).toBe('No file selected');
    view.unmount();
  });
});
