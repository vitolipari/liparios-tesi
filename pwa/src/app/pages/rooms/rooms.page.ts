import {Component, inject, OnInit, signal} from '@angular/core';
import {PageTitleComponent} from '../../components/page-title.component/page-title.component';
import {firstValueFrom} from 'rxjs';
import {DeviceType, ZoneType} from '../devices/devices.models';
import {RoomsApiService} from './rooms-api';
import {DeviceStoreService} from '../devices/device-store';
import {Router} from '@angular/router';
import {urlDecode} from '../../utils/string-utils';
import {LongPressDirective} from '../../directives/long-press.directive';
import {Checkbox, CheckboxChangeEvent} from 'primeng/checkbox';
import {Button} from 'primeng/button';
import {GaugeMeteredComponent} from '../../components/gauge-metered.component/gauge-metered.component';



export type RoomInfoGaugeType = {
    roomID: number;     // i valori di ogni stanza restano separati
    channel: string;
    list: number[];
    average: number;
    minimo: number;
    massimo: number;
    unit: string;
    angolo: number;
};


@Component({
  selector: 'rooms-page',
    imports: [
        PageTitleComponent,
        LongPressDirective,
        Checkbox,
        Button,
        GaugeMeteredComponent
    ],
  templateUrl: './rooms.page.html',
  styleUrl: './rooms.page.css',
})
export class RoomsPage implements OnInit {

    // constant

    // variables
    selectedRooms: ZoneType[] = [];
    device_count: number = 0;

    // signals
    readonly roomsLoading = signal(true);
    readonly roomsError = signal<string | null>(null);
    readonly rooms = signal<ZoneType[]>([]);
    readonly isInSelection = signal<boolean>(false);
    readonly info = signal<RoomInfoGaugeType[]>([]);
    readonly isInfoInWait = signal<boolean>(true);

    // services
    private readonly roomsApi = inject(RoomsApiService);
    private readonly deviceStore = inject(DeviceStoreService);
    private readonly router = inject(Router);
    protected readonly inWaiting = signal<boolean>(false);

    ngOnInit(): void {
        this.loadAllRooms();
    }

    protected addRoom() {
        this.router.navigate(
            ['/new-room'],
            {
                state: {
                    from: 'roomsPage'
                }
            }
        );
    }

    private loadAllRooms() {
        this.roomsLoading.set(true);
        this.roomsError.set(null);


        return firstValueFrom(this.roomsApi.searchRooms())
            .then((rooms: ZoneType[]) => {

                let normalizedRooms =
                    rooms
                        .map((room) => ({
                            ...room,
                            device_list: room.device_list || ''
                            // devices:
                            //     (room.device_list || '')
                            //         .split(',')
                            //         .filter((id: string) => !!id)
                                    // .map((id: string) => parseInt(id)),
                        }))
                        .map((room) => {
                            room.devices =
                                (room.device_list || '')
                                    .split(',')
                                    .filter((x: any) => !!x)
                                    .map((x: any) => ({id: parseInt('' +x)} as DeviceType))
                                    // .length
                            ;
                            return {
                                ...room
                            };
                        })
                        .map((room: ZoneType) => {

                            let roomID: number = parseInt(''+ room.id);

                            // caricamento di tutti i canali dei dispositivi
                            firstValueFrom(this.roomsApi.loadChannels( roomID ))
                                .then((channelStatus: {id: number; name: string; channel: string[]; status: Array<number | string | boolean | null>; unit: Array<string> | null;}[]) => {
                                    channelStatus
                                        .map((deviceChannelsAndStatuses: {id: number; name: string; channel: string[]; status: Array<number | string | boolean | null>; unit: Array<string> | null;}) => {
                                            deviceChannelsAndStatuses.channel
                                                // tutti i canali del dispositivo corrente
                                                .forEach((channel: string) => {

                                                    let index: number = deviceChannelsAndStatuses.channel.indexOf( channel );
                                                    let value: number = parseFloat(''+ (deviceChannelsAndStatuses.status || [])[index]);
                                                    // un canale senza valore numerico (null, acceso/spento, testo) non entra nella media
                                                    if( isNaN(value) ) {
                                                        return;
                                                    }

                                                    let targetInfo = this.info().find((channelInfo: RoomInfoGaugeType) => (channelInfo.roomID === roomID) && (channelInfo.channel === channel));
                                                    if( !!targetInfo ) {
                                                        targetInfo.list.push( value );
                                                    }
                                                    else {
                                                        this.info().push({
                                                            roomID: roomID,
                                                            channel: channel,
                                                            list: [ value ],
                                                            average: 0,
                                                            minimo: 0,
                                                            massimo: 0,
                                                            angolo: 0,
                                                            unit:
                                                                ((!!deviceChannelsAndStatuses.unit) && (!!Array.isArray(deviceChannelsAndStatuses.unit)))
                                                                    ? deviceChannelsAndStatuses.unit[index]
                                                                    : ''
                                                            ,
                                                        });
                                                    }
                                                })
                                            ;


                                        })
                                    ;

                                    this.info()
                                        .forEach((i: RoomInfoGaugeType) => {
                                            i.average = i.list.reduce((average: number, value: number) => average + value, 0) / i.list.length
                                            i.average = Math.floor(i.average * 100) / 100;
                                            i.minimo = Math.min(...i.list);
                                            i.massimo = Math.max(...i.list);
                                            i.angolo = (
                                                    Math.floor(
                                                        (
                                                            (i.average - i.minimo)
                                                            *
                                                            (-180 / (i.massimo - i.minimo || 1))
                                                        ) * 100
                                                    ) / 100
                                            ) -90;
                                        })
                                    ;

                                    console.log('info da controllare');
                                    console.log(this.info());


                                    // array nuovo: il signal avvisa la pagina anche per le stanze che rispondono dopo la prima
                                    this.info.set([...this.info()]);
                                    this.isInfoInWait.set(false);


                                })
                                .catch((e: any) => {
                                    console.log(`errore in loadAllRooms: canali della stanza ${ roomID }`);
                                    console.log(e);
                                    this.isInfoInWait.set(false);
                                })
                            ;

                            // console.log(normalizedRooms);
                            // this.rooms.set(normalizedRooms);

                            return room;
                        })
                ;

                console.log('rooms arrivate');
                console.log(normalizedRooms);
                this.rooms.set(normalizedRooms);
                this.roomsLoading.set(false);



            })
            .catch((error: unknown) => {
                console.log('errore in loadAllRooms: lettura delle stanze');
                console.log(error);


                this.roomsLoading.set(false);
            });


    }

    protected gotoDetailsRoom(room: ZoneType) {
        this.router.navigate(['room-page', room.id], {
                queryParams: {},
                state: {
                    details: room,
                    info: this.info()
                }
            });
    }


    onLongPress(room: ZoneType) {
        console.log('inizio delle selezione');
        this.isInSelection.set(true);

    }

    protected toggleSelctedRooms(room: ZoneType, event: CheckboxChangeEvent) {
        this.selectedRooms =
            this.selectedRooms.filter((selected: ZoneType) => selected.id !== room.id);
        if (!!event.checked) {
            this.selectedRooms.push(room);
        }
    }

    protected deleteMultiRoom() {
        this.inWaiting.set(true);
        firstValueFrom(this.roomsApi.deleteRooms(this.selectedRooms))
            .then((rooms: ZoneType) => {

                // i dispositivi delle stanze eliminate restano senza stanza: la lista condivisa si rilegge
                this.deviceStore.forgetDevices();
                this.router.navigate(['/'], {
                    queryParams: {
                        from: 'MULTI_DELETE_ROOMS'
                    },
                    state: {
                        deleted: this.selectedRooms
                    }
                });

            })
            .catch((error: unknown) => {
                console.log('errore in deleteMultiRoom');
                console.log(error);


                this.roomsLoading.set(false);
                this.inWaiting.set(false);
            });
    }

    // Il click sulla checkbox non deve arrivare a room-block (apertura della stanza).
    // Niente preventDefault: sulla checkbox annullerebbe il cambio di stato.

    protected stopPropagation(event: MouseEvent) {
        event.stopPropagation();
    }

    isBlockInfoToShow = (roomID: number | string) => (
        !!(
            this.info()
                .filter((i) => i.roomID === parseInt(''+ roomID))
                .filter((i) => ['temperature', 'humidity'].includes(i.channel))
                .map((i) => i.average)
                .some((average) => !!average)
        )
    );

}

